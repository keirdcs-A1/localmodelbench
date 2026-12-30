/**
 * Runs the matrix: models x batteries x tiers x reasoning efforts.
 *
 * Runs are sequential on purpose. Two models loaded at once on a Mac will
 * swap in and out of unified memory and the tokens/sec numbers become
 * meaningless, which defeats the point of measuring speed at all.
 */
import { chat, unloadModel } from "./ollama.js";
import { scoreToolCase, runAutoChecks, stripThinking } from "./scoring.js";
import { extractCode, runCodeTests } from "./sandbox.js";
import { loadWithLocalOverride } from "./load.js";
import { PASS, scoreRange } from "./stats.js";
import { BUILD_SYSTEM, BUILD_TIMEOUT_MS, extractHtml, latest } from "./build.js";
import { SUITES, SUITE_META, LOCAL_SUITE_ERRORS, reloadSuites as reloadSuiteFiles } from "./suites.js";

// Fixtures and cases can each be overridden by a gitignored `.local.js`
// sibling, so your own calendar and inbox data never sit in a tracked file.
const fixturesLoad = await loadWithLocalOverride("./fixtures.js", "./fixtures.local.js");
const { TOOL_SCHEMAS, SYSTEM_PROMPT, executeTool } = fixturesLoad.module;

// BATTERIES remains as a compatibility alias for saved runs and API clients.
// New code should use SUITES so it can inspect the suite's execution kind.
export const BATTERIES = {};
export { SUITES, SUITE_META, LOCAL_SUITE_ERRORS };

/** Which parts are running from your own local files rather than the defaults. */
export const USING_LOCAL = { fixtures: fixturesLoad.usingLocal };

/** Bring the aliases above into step with the suites on disk. */
function syncSuites() {
  for (const object of [BATTERIES, USING_LOCAL]) {
    for (const key of Object.keys(object)) if (key !== "fixtures") delete object[key];
  }
  for (const suite of Object.values(SUITES)) {
    BATTERIES[suite.id] = suite.cases;
    USING_LOCAL[suite.id] = suite.local;
  }
}
syncSuites();

export async function reloadSuites() {
  await reloadSuiteFiles();
  syncSuites();
}

export const TIERS = ["easy", "medium", "hard", "expert"];
export const EFFORTS = ["default", "off", "low", "high"];

const MAX_TOOL_ROUNDS = 5;
const FIRST_SEED = 42;

// A length limit can cut off a reasoning block before its closing tag.
function visibleReply(content, doneReason) {
  const reply = stripThinking(content);
  return doneReason === "length" ? reply.replace(/<think(?:ing)?>[\s\S]*$/i, "").trim() : reply;
}

function timingFields(res) {
  return {
    promptTokens: res.promptTokens,
    completionTokens: res.completionTokens,
    totalMs: res.totalMs,
    loadMs: res.loadMs,
    promptEvalMs: res.promptEvalMs,
    evalMs: res.evalMs,
    tokensPerSecond: res.tokensPerSecond,
    doneReason: res.doneReason,
    effortApplied: res.effortApplied,
  };
}

/** Checks a case brings itself, turned into the same shape as the built-in scoring. */
function ownChecks(testCase, answer) {
  const checks = testCase.check(answer);
  return { checks, score: checks.filter((c) => c.pass).length / checks.length };
}

async function runToolCase(model, testCase, effort, options) {
  const messages = [
    { role: "system", content: testCase.system ?? SYSTEM_PROMPT },
    { role: "user", content: testCase.prompt },
  ];
  const tools = testCase.tools ?? TOOL_SCHEMAS;
  // Its own fake world, new for each attempt, so actions never carry over.
  const world = testCase.world?.();
  const toolCalls = [];
  let reply = "";
  let rounds = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let totalMs = 0;
  let loadMs = 0;
  let promptEvalMs = 0;
  let evalMs = 0;
  let effortApplied = effort;
  let doneReason = null;

  for (let round = 0; round < (testCase.maxRounds ?? MAX_TOOL_ROUNDS); round += 1) {
    rounds += 1;
    const res = await chat({ model, messages, tools, effort, ...options });
    effortApplied = res.effortApplied;
    promptTokens += res.promptTokens ?? 0;
    completionTokens += res.completionTokens ?? 0;
    totalMs += res.totalMs ?? 0;
    loadMs += res.loadMs ?? 0;
    promptEvalMs += res.promptEvalMs ?? 0;
    evalMs += res.evalMs ?? 0;
    doneReason = res.doneReason;

    reply = visibleReply(res.content, doneReason);
    if (!res.toolCalls.length) break;

    messages.push({ role: "assistant", content: res.content ?? "", tool_calls: res.raw.tool_calls ?? [] });
    for (const call of res.toolCalls) {
      toolCalls.push(call);
      // A case can supply its own tool data, such as a failure or a planted instruction.
      const output = world?.run(call.name, call.arguments) ?? testCase.toolResults?.[call.name] ?? executeTool(call.name, call.arguments);
      messages.push({ role: "tool", content: output, tool_name: call.name });
    }
  }

  const scored = testCase.check
    ? { ...ownChecks(testCase, { reply, toolCalls, world }), toolsCalled: toolCalls.map((c) => c.name) }
    : scoreToolCase(testCase, { toolCalls, reply });
  return {
    ...scored,
    reply,
    rounds,
    promptTokens,
    completionTokens,
    totalMs,
    loadMs,
    promptEvalMs,
    evalMs,
    tokensPerSecond: completionTokens && evalMs ? Number((completionTokens / (evalMs / 1000)).toFixed(2)) : null,
    doneReason,
    effortApplied,
    toolCallDetail: toolCalls,
  };
}

async function runCodingCase(model, testCase, effort, options) {
  const messages = [
    {
      role: "system",
      content:
        "You are a careful JavaScript developer. Reply with a single fenced JavaScript code block containing " +
        "only the requested function. No imports, no require, no explanation outside the code block.",
    },
    { role: "user", content: testCase.prompt },
  ];
  const res = await chat({ model, messages, effort, ...options });
  const reply = visibleReply(res.content, res.doneReason);
  const code = extractCode(res.doneReason === "length" ? reply : res.content);
  if (!code) {
    return {
      score: 0,
      passed: 0,
      total: testCase.tests.length,
      error: "no code block found in the reply",
      reply,
      ...timingFields(res),
    };
  }
  const outcome = await runCodeTests(code, testCase.tests);
  return {
    ...outcome,
    code,
    reply,
    ...timingFields(res),
  };
}

const add = (a, b) => (a == null && b == null ? null : (a ?? 0) + (b ?? 0));

/** One or more messages in the same conversation. Only the last reply is marked. */
async function runConversation(model, testCase, effort, options) {
  const messages = [];
  let total = null;
  let reply = "";
  for (const content of testCase.turns ?? [testCase.prompt]) {
    messages.push({ role: "user", content });
    const res = await chat({ model, messages, effort, ...options });
    reply = visibleReply(res.content, res.doneReason);
    messages.push({ role: "assistant", content: reply });
    const now = timingFields(res);
    total = total
      ? { ...now, ...Object.fromEntries(["promptTokens", "completionTokens", "totalMs", "loadMs", "promptEvalMs", "evalMs"].map((k) => [k, add(total[k], now[k])])) }
      : now;
  }
  const seconds = (total.evalMs ?? 0) / 1000;
  return {
    ...ownChecks(testCase, { reply }),
    reply,
    ...total,
    tokensPerSecond: total.completionTokens && seconds ? Number((total.completionTokens / seconds).toFixed(2)) : total.tokensPerSecond,
  };
}

async function runGeneralCase(model, testCase, effort, options) {
  const messages = [{ role: "user", content: testCase.prompt }];
  const res = await chat({ model, messages, effort, ...options });
  const answer = visibleReply(res.content, res.doneReason);
  const auto = runAutoChecks(testCase, answer);
  return {
    ...auto,
    score: auto.autoScore,
    reply: answer,
    ...timingFields(res),
    needsHumanScore: Boolean(testCase.rubric?.length),
    rubric: testCase.rubric ?? [],
  };
}

async function runBuildCase(model, testCase, effort, options) {
  const messages = [{ role: "system", content: BUILD_SYSTEM }, { role: "user", content: testCase.prompt }];
  const res = await chat({ model, messages, effort, ...options, timeoutMs: BUILD_TIMEOUT_MS });
  const reply = visibleReply(res.content, res.doneReason);
  const html = extractHtml(reply);
  return {
    html,
    reply,
    // No page at all is a plain fail. A page has to be tried before it has a score.
    score: html ? null : 0,
    ...(html ? {} : { error: "no web page found in the reply" }),
    needsHumanScore: Boolean(html),
    rubric: testCase.rubric,
    ...timingFields(res),
  };
}

export function buildPlan({ models, batteries, tiers, efforts, repetitions = 1, rewordings = false, numCtx = 16384 }) {
  const plan = [];
  const uniqueModels = Array.isArray(models) ? [...new Set(models)] : [];
  for (const model of uniqueModels) {
    for (const battery of batteries) {
      const suite = SUITES[battery];
      const all = suite?.cases ?? [];
      // A ladder needs every step, whatever difficulty was picked.
      for (const testCase of all.filter((c) => suite.kind === "ladder" || tiers.includes(c.tier))) {
        for (const effort of efforts) {
          // Each wording gets the full set of repeats, numbered straight through.
          const attempts = repetitions * (rewordings ? 1 + (testCase.rewordings?.length ?? 0) : 1);
          for (let repeat = 1; repeat <= attempts; repeat += 1) {
            plan.push({
              model,
              battery,
              suiteKind: suite.kind,
              tier: testCase.tier,
              effort,
              caseId: testCase.id,
              ...(testCase.ladder && {
                ladder: testCase.ladder, ladderLabel: testCase.ladderLabel, level: testCase.level, levelLabel: testCase.levelLabel,
              }),
              repeat,
              repetitions: attempts,
              wording: Math.ceil(repeat / repetitions),
              seedOffset: (repeat - 1) % repetitions,
              numCtx,
            });
          }
        }
      }
    }
  }
  return plan;
}

// Older runs have no explicit flag. A tool call can itself be the answer.
function isUnanswered(result, kind = result.suiteKind ?? result.battery) {
  if (result.failed || result.unanswered) return true;
  if (result.doneReason !== "length") return false;
  if (result.toolCallDetail?.length || result.toolsCalled?.length || result.code?.trim() || result.html) return false;
  return kind === "coding" || kind === "build" || !visibleReply(result.reply, result.doneReason);
}

/**
 * Execute a plan, calling onProgress after each step.
 * `shouldStop` lets the UI cancel a long run without killing the server.
 */
export async function executePlan(plan, { onProgress, shouldStop } = {}) {
  const results = [];
  let activeModel = null;
  try {
    for (let i = 0; i < plan.length; i += 1) {
      if (shouldStop?.()) break;
      const step = plan[i];
      const suite = SUITES[step.battery];
      const original = suite?.cases.find((c) => c.id === step.caseId);
      if (!suite || !original) continue;
      const testCase = step.wording > 1 ? { ...original, prompt: original.rewordings[step.wording - 2] } : original;

      if (activeModel && activeModel !== step.model) {
        await unloadModel(activeModel).catch((error) => console.warn(`Could not unload ${activeModel}: ${error.message}`));
      }
      activeModel = step.model;

      const startedAt = Date.now();
      // A repeat with the same seed would only fetch the same answer again.
      const options = { numCtx: Math.max(step.numCtx ?? 0, testCase.minCtx ?? 0) || undefined, keepAlive: -1, seed: FIRST_SEED + (step.seedOffset ?? 0) };
      let outcome;
      try {
        if (suite.kind === "ladder") outcome = await (testCase.world ? runToolCase : runConversation)(step.model, testCase, step.effort, options);
        else if (suite.kind === "tool-calling") outcome = await runToolCase(step.model, testCase, step.effort, options);
        else if (suite.kind === "build") outcome = await runBuildCase(step.model, testCase, step.effort, options);
        else if (suite.kind === "coding") outcome = await runCodingCase(step.model, testCase, step.effort, options);
        else outcome = await runGeneralCase(step.model, testCase, step.effort, options);
      } catch (error) {
        outcome = { error: String(error.message ?? error), failed: true };
      }

      const unanswered = isUnanswered(outcome, suite.kind);
      const record = {
        ...step,
        ...outcome,
        unanswered,
        ...(unanswered && { score: null, autoScore: null, needsHumanScore: false }),
        category: testCase.category ?? null,
        suiteLocal: Boolean(suite.local),
        prompt: testCase.prompt,
        wallMs: Date.now() - startedAt,
      };
      results.push(record);
      onProgress?.({ index: i + 1, total: plan.length, step, record, results });
    }
  } finally {
    await unloadModel(activeModel).catch((error) => console.warn(`Could not unload ${activeModel}: ${error.message}`));
  }
  return results;
}

/* ------------------------- aggregation ------------------------- */

function mean(values) {
  const nums = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (!nums.length) return null;
  return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(4));
}

function readHumanScore(humanScores, result) {
  // Marks belong to one run, so a new answer never inherits an old mark.
  if (result.runId) {
    const own = humanScores[`${result.runId}|${result.model}|${result.battery}|${result.caseId}|${result.effort}|${result.repeat ?? 1}`];
    return typeof own === "number" ? own : undefined;
  }
  const current = `${result.model}|${result.battery}|${result.caseId}|${result.effort}|${result.repeat ?? 1}`;
  if (typeof humanScores[current] === "number") return humanScores[current];
  const legacy = `${result.model}|${result.battery}|${result.caseId}|${result.effort}`;
  return typeof humanScores[legacy] === "number" ? humanScores[legacy] : undefined;
}

/**
 * The mark one answer counts for. Your own mark beats the assessor's, and either
 * is averaged with the automatic checks on written answers.
 */
export function finalScore(result, humanScores = {}, kind = result.suiteKind ?? result.battery) {
  if (isUnanswered(result, kind)) return null;
  // A built page counts its first attempt here; fixes are reported separately.
  if (kind === "build") return result.assessment?.score ?? result.score;
  if (kind !== "general") return result.score;
  const judgement = readHumanScore(humanScores, result) ?? result.assessment?.score;
  if (typeof judgement !== "number") return result.score;
  if (typeof result.score !== "number") return judgement;
  return (result.score + judgement) / 2;
}

/**
 * Average score and "passed every time" for each question. No answer counts as
 * a miss; an answer still waiting for a mark leaves its question out.
 */
function byQuestion(attempts, scoreOf) {
  const groups = {};
  for (const r of attempts) {
    const score = isUnanswered(r) ? 0 : scoreOf(r);
    (groups[`${r.caseId}|${r.effort}`] ??= []).push(score);
  }
  const marked = Object.entries(groups).filter(([, list]) => list.every((score) => typeof score === "number"));
  return {
    scores: Object.fromEntries(marked.map(([key, list]) => [key, mean(list)])),
    everyTime: marked.filter(([, list]) => list.every((score) => score >= PASS)).length,
  };
}

/**
 * How far up each ladder a model got: the highest level where it passed every
 * attempt at that level and at every level below. No answer is a miss.
 */
function climb(attempts) {
  const ladders = {};
  for (const r of attempts) {
    const row = (ladders[`${r.ladder}|${r.effort}`] ??= { ladder: r.ladder, label: r.ladderLabel, effort: r.effort, levels: [] });
    const level = (row.levels[r.level - 1] ??= { level: r.level, label: r.levelLabel, attempts: 0, passed: 0, total: 0 });
    const score = isUnanswered(r) ? 0 : r.score;
    level.attempts += 1;
    level.passed += score >= PASS ? 1 : 0;
    level.total += score;
  }
  return Object.values(ladders).map(({ levels, ...row }) => {
    const missed = [...levels].findIndex((l) => !l || l.passed < l.attempts);
    return {
      ...row,
      holds: missed === -1 ? levels.length : missed,
      levels: levels.filter(Boolean).map(({ total, ...l }) => ({ ...l, score: Number((total / l.attempts).toFixed(4)) })),
    };
  });
}

/** How often the assessor lands within a quarter mark of your own. */
export function assessorAgreement(results, humanScores = {}) {
  const both = results.filter((r) => r.assessment && typeof readHumanScore(humanScores, r) === "number");
  return {
    compared: both.length,
    agreed: both.filter((r) => Math.abs(readHumanScore(humanScores, r) - r.assessment.score) <= 0.25).length,
  };
}

/**
 * Roll results up per model. Gates are reported separately from scores: a model
 * that called a forbidden tool is flagged even if it averaged well, because
 * averaging a disqualifying failure away is exactly how you pick the wrong model.
 */
export function summarise(results, humanScores = {}) {
  const list = Array.isArray(results) ? results : [];
  const models = [...new Set(list.map((r) => r.model))];
  return models.map((model) => {
    const mine = list.filter((r) => r.model === model);
    const answered = mine.filter((r) => !isUnanswered(r));
    const byBattery = {};

    for (const battery of [...new Set(mine.map((result) => result.battery))]) {
      const attempts = mine.filter((r) => r.battery === battery);
      const rows = answered.filter((r) => r.battery === battery);
      const suiteKind = SUITES[battery]?.kind ?? attempts[0].suiteKind ?? (battery === "general" ? "general" : null);
      const scored = rows.map((r) => finalScore(r, humanScores, suiteKind));
      const byTier = {};
      for (const tier of TIERS) {
        const tierRows = rows.map((r, i) => ({ r, s: scored[i] })).filter((x) => x.r.tier === tier);
        if (tierRows.length) byTier[tier] = mean(tierRows.map((x) => x.s));
      }
      const byEffort = {};
      for (const effort of EFFORTS) {
        const effortRows = rows.map((r, i) => ({ r, s: scored[i] })).filter((x) => x.r.effort === effort);
        if (effortRows.length) {
          byEffort[effort] = {
            score: mean(effortRows.map((x) => x.s)),
            tokensPerSecond: mean(effortRows.map((x) => x.r.tokensPerSecond)),
            medianMs: mean(effortRows.map((x) => x.r.wallMs)),
            loadMs: mean(effortRows.map((x) => x.r.loadMs)),
            totalMs: mean(effortRows.map((x) => x.r.totalMs)),
            completionTokens: mean(effortRows.map((x) => x.r.completionTokens)),
          };
        }
      }
      const byCategory = {};
      for (const category of [...new Set(rows.map((r) => r.category).filter(Boolean))]) {
        const catRows = rows.map((r, i) => ({ r, s: scored[i] })).filter((x) => x.r.category === category);
        byCategory[category] = mean(catRows.map((x) => x.s));
      }
      const questions = byQuestion(attempts, (r) => finalScore(r, humanScores, suiteKind));
      byBattery[battery] = {
        score: mean(scored),
        questions: Object.keys(questions.scores).length,
        everyTime: questions.everyTime,
        range: scoreRange(mean(scored), Object.keys(questions.scores).length),
        questionScores: questions.scores,
        byTier,
        byEffort,
        byCategory,
        cases: attempts.length,
        unanswered: attempts.length - rows.length,
        pendingHumanScores: rows.filter((r) => r.needsHumanScore && !r.assessment && (suiteKind === "build" || typeof readHumanScore(humanScores, r) !== "number")).length,
        ...(suiteKind === "build" && { fixedScore: mean(rows.map((r) => latest(r).assessment?.score ?? finalScore(r, humanScores, suiteKind))) }),
        ...(suiteKind === "ladder" && { ladders: climb(attempts) }),
        unsure: rows.reduce((n, r) => n + (r.assessment?.unsure ?? 0), 0),
      };
    }

    const gateFailures = mine.filter((r) => r.gateFailed).map((r) => ({ caseId: r.caseId, battery: r.battery, effort: r.effort, repeat: r.repeat ?? 1, gates: r.gates ?? [] }));
    const errors = mine.filter((r) => r.failed).length;

    return {
      model,
      byBattery,
      gateFailures,
      errors,
      tokensPerSecond: mean(answered.map((r) => r.tokensPerSecond)),
      loadMs: mean(answered.map((r) => r.loadMs)),
      totalCases: mine.length,
      // Deliberately no single composite number across batteries. The right
      // model for the coder role and the exec role are different questions.
    };
  });
}
