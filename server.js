#!/usr/bin/env node
/**
 * ModelBench: a local scoreboard for local models.
 *
 * Zero dependencies. Start it with `node server.js` and open the address it
 * prints. It talks to Ollama on 127.0.0.1:11434 and never sends anything off
 * the machine.
 */
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

import { ping, listModels, showModel } from "./lib/ollama.js";
import { readInventory, annotate } from "./lib/inventory.js";
import {
  buildPlan,
  executePlan,
  summarise,
  finalScore,
  assessorAgreement,
  reloadSuites,
  SUITES,
  BATTERIES,
  SUITE_META,
  LOCAL_SUITE_ERRORS,
  TIERS,
  EFFORTS,
  USING_LOCAL, findSaved, isUnanswered } from "./lib/runner.js";
import { saveJsonSuite, deleteJsonSuite } from "./lib/suites.js";
import { judge, releaseAssessor, summariseMarks } from "./lib/assessor.js";
import { buildReport } from "./lib/report.js";
import { timeLeft, timing } from "./lib/progress.js";
import { whyUnfinished } from "./lib/unfinished.js";
import { ANSWER_TIMEOUT_MS, chat } from "./lib/ollama.js";
import { extractHtml, fixMessages, latest, MAX_FIX_ROUNDS } from "./lib/build.js";
import { draftTest } from "./lib/draft.js";
import { saveRun, loadRun, listRuns, loadHumanScores, saveHumanScore, reconcileStaleRuns } from "./lib/store.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, "public");
const PORT = Number(process.env.PORT || 4321);

/** Model roles read from an agent config.json, if one is pointed at. */
const CONFIG_PATH = process.env.MODELBENCH_AGENT_CONFIG || "";

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json" };

/** Live run state. One run at a time: models must not compete for memory. */
let current = null;
/** The marking job, if one has been started. */
let marking = null;

const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;

/**
 * The server only listens on this computer, but any web page you visit can still
 * send requests to it. Refuse other host names, and changes sent by other sites.
 * Browsers always send Origin on those; scripts and Claude send none.
 */
function refusal(req) {
  const host = req.headers.host;
  if (host && !LOCAL_HOST.test(host)) return "unexpected host name";
  if (req.method === "GET" || req.method === "HEAD") return null;
  const origin = req.headers.origin;
  if (origin && origin !== `http://${host}`) return "request came from another site";
  return null;
}

/** Answers from the fifteen newest saved runs, newest first. Kept until a run starts or ends. */
let pastRuns = null;
function loadPast() {
  pastRuns ??= (async () => {
    const runs = [];
    for (const { id } of (await listRuns({ activeRunId: current?.run?.id })).slice(0, 15)) {
      const run = await loadRun(id, { activeRunId: current?.run?.id });
      if (id !== current?.run?.id || run?.status !== "running") runs.push((run?.results ?? []).map((r) => ({ ...r, runId: r.runId ?? id })));
    }
    return runs;
  })().catch(() => []);
  return pastRuns;
}
const timingsOf = (runs) => runs.map((rows) => rows.filter((r) => whyUnfinished(r, isUnanswered(r)) !== "error").map(timing));

/** A plan, with the saved answers it can use and the steps they cover marked. */
async function planRun(config) {
  const plan = buildPlan(config);
  const digests = Object.fromEntries((await listModels().catch(() => [])).map((m) => [m.name, m.digest]));
  const runs = await loadPast();
  const saved = findSaved(plan, runs, digests);
  if (config.reuse) for (const step of saved.keys()) step.reused = true;
  for (const step of plan) if (digests[step.model]) step.digest = digests[step.model];
  return { plan, runs, saved };
}

/** Answers in a run that still need a judgement, with any that must stay on this computer removed. */
function toMark(run, { assessor, includePrivate = false, redo = false }) {
  const cloud = assessor !== "local";
  const wanted = (run.results ?? []).filter((r) => r.rubric?.length && r.suiteKind !== "build" && !r.unanswered && !r.failed && (redo || r.assessment?.assessor !== assessor));
  const eligible = cloud && !includePrivate ? wanted.filter((r) => !(r.suiteLocal ?? SUITES[r.battery]?.local ?? true)) : wanted;
  return { eligible, heldBack: wanted.length - eligible.length };
}

async function startMarking({ run, assessor, model, includePrivate, redo }) {
  const { eligible, heldBack } = toMark(run, { assessor, includePrivate, redo });
  const job = { runId: run.id, assessor, total: eligible.length, done: 0, failed: 0, heldBack, error: null, running: true };
  marking = job;
  (async () => {
    // Shuffled, so no model's answers are always marked first.
    const queue = [...eligible].sort(() => Math.random() - 0.5);
    for (const result of queue) {
      try {
        result.assessment = await judge(result, { assessor, model });
      } catch (error) {
        job.failed += 1;
        job.error = String(error.message ?? error);
        // Nothing has worked yet, so the set-up is wrong. Stop early.
        if (job.failed >= 3 && job.failed === job.done + 1) break;
      }
      job.done += 1;
      if (job.done % 5 === 0) await saveRun(run).catch(() => {});
    }
    await releaseAssessor({ assessor, model });
    await saveRun(run).catch((error) => { job.error = String(error.message ?? error); });
    job.running = false;
  })();
  return job;
}

/** The fix round, if one has been started. */
let fixing = null;

const busy = () => current?.run.status === "running" || Boolean(marking?.running) || Boolean(fixing?.running);

/** Send each listed page back to the model that wrote it, one at a time. */
function startFixes(run, requests) {
  const job = { runId: run.id, total: requests.length, done: 0, error: null, running: true };
  fixing = job;
  (async () => {
    for (const { result, errors, failed } of requests) {
      try {
        const res = await chat({ model: result.model, messages: fixMessages(result.prompt, latest(result).html, errors, failed),
          effort: result.effort, numCtx: run.config.numCtx, timeoutMs: ANSWER_TIMEOUT_MS });
        const html = extractHtml(res.content);
        if (!html) throw new Error("no web page found in the reply");
        (result.fixes ??= []).push({ html, errors, failed });
        await saveRun(run);
      } catch (error) {
        job.error = `${result.model}: ${error.message ?? error}`;
      }
      job.done += 1;
      await releaseAssessor({ assessor: "local", model: result.model });
    }
    job.running = false;
  })();
  return job;
}

async function inventorySizes() {
  try {
    return Object.fromEntries((await listModels()).map((m) => [m.name, m.size]));
  } catch {
    return {};
  }
}

async function readRoleMap() {
  if (!CONFIG_PATH) return {};
  try {
    const config = JSON.parse(await readFile(CONFIG_PATH, "utf8"));
    const map = {};
    const add = (name, role) => {
      if (!name) return;
      map[name] = map[name] ?? [];
      if (!map[name].includes(role)) map[name].push(role);
    };
    for (const [role, name] of Object.entries(config.models ?? {})) add(name, role);
    for (const [role, name] of Object.entries(config.modelRouting ?? {})) add(name, `routing:${role}`);
    if (config.model?.name) add(config.model.name, "model.name");
    if (config.chat?.summariserModel) add(config.chat.summariserModel, "summariser");
    return map;
  } catch {
    return {};
  }
}

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(payload) });
  res.end(payload);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
    if (chunks.reduce((n, c) => n + c.length, 0) > 2_000_000) throw new Error("body too large");
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function serveStatic(res, urlPath) {
  const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  const file = path.join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end("forbidden"); }
  try {
    await stat(file);
    const body = await readFile(file);
    const headers = { "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream" };
    // Built pages run in sealed frames. This stops one sending its frame to another site.
    if (rel === "index.html") headers["Content-Security-Policy"] = "frame-src 'none'; object-src 'none'";
    res.writeHead(200, headers);
    res.end(body);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
  }
}

/** What to run, from a request, or the reason it can't be run. */
function readConfig(body) {
  const repetitions = Number(body.repetitions ?? 1);
  const numCtx = Number(body.numCtx ?? 16384);
  const config = {
    models: (body.models ?? []).filter(Boolean),
    batteries: (body.batteries ?? []).filter((b) => BATTERIES[b]),
    tiers: (body.tiers ?? []).filter((t) => TIERS.includes(t)),
    efforts: (body.efforts ?? []).filter((e) => EFFORTS.includes(e)),
    repetitions,
    rewordings: body.rewordings === true,
    reuse: body.reuse === true,
    numCtx,
  };
  if (!config.models.length || !config.batteries.length || !config.tiers.length || !config.efforts.length) {
    return { error: "pick at least one model, battery, tier and effort" };
  }
  if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > 5) {
    return { error: "repetitions must be an integer from 1 to 5" };
  }
  if (!Number.isInteger(numCtx) || numCtx < 2048 || numCtx > 262144) {
    return { error: "context size must be between 2,048 and 262,144 tokens" };
  }
  return { config };
}

async function startRun(config) {
  pastRuns = null;
  const { plan, runs, saved } = await planRun(config);
  const run = {
    id: `run-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 6)}`,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    status: "running",
    config,
    total: plan.length,
    done: 0,
    results: [],
  };
  const past = timingsOf(runs);
  current = { run, plan, past, cancelled: false, currentStep: plan[0] ?? null, stepStartedAt: Date.now() };
  await saveRun(run);

  // One write at a time, so an older copy can never land on top of a newer one.
  let saving = Promise.resolve();

  // Fire and forget: the UI polls /api/run/status.
  (async () => {
    try {
      const results = await executePlan(plan, {
        shouldStop: () => current?.cancelled,
        saved: config.reuse ? saved : undefined,
        onProgress: ({ index, record, step }) => {
          record.runId = run.id;
          run.done = index;
          run.results.push(record);
          if (current) {
            current.currentStep = plan[index] ?? null;
            current.stepStartedAt = Date.now();
          }
          // After every answer, so nothing is lost and the file shows it is alive.
          saving = saving.then(() => saveRun(run)).catch(() => {});
        },
      });
      run.results = results;
      run.status = current?.cancelled ? "cancelled" : "finished";
    } catch (error) {
      run.status = "failed";
      run.error = String(error.message ?? error);
    } finally {
      run.finishedAt = new Date().toISOString();
      // Levels skipped after a model broke were planned but never needed.
      if (run.status === "finished") run.total = run.results.length;
      run.done = run.results.length;
      await saving;
      await saveRun(run).catch(() => {});
      pastRuns = null;
    }
  })();

  return run;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const route = url.pathname;

  try {
    const refused = refusal(req);
    if (refused) return json(res, 403, { error: refused });

    if (route === "/api/health") {
      return json(res, 200, {
        ...(await ping()),
        batteries: Object.keys(BATTERIES),
        suites: SUITE_META,
        tiers: TIERS,
        efforts: EFFORTS,
        usingLocal: USING_LOCAL,
        localSuiteErrors: LOCAL_SUITE_ERRORS,
      });
    }

    if (route === "/api/models") {
      const status = await ping();
      if (!status.ok) return json(res, 200, { ok: false, reason: status.reason, host: status.host, models: [] });
      const models = await listModels();
      const details = {};
      for (const model of models) details[model.name] = await showModel(model.name);
      const inventory = await readInventory();
      const roleMap = await readRoleMap();
      return json(res, 200, {
        ok: true,
        host: status.host,
        models: annotate(inventory, models, details, roleMap),
        inventory: { available: inventory.available, reason: inventory.reason ?? null, totals: inventory.totals },
        rolesFrom: CONFIG_PATH || null,
      });
    }

    if (route === "/api/benchmarks") {
      const out = {};
      for (const [name, cases] of Object.entries(BATTERIES)) {
        out[name] = cases.map((c) => ({ id: c.id, tier: c.tier, category: c.category ?? null, prompt: c.prompt, humanScored: Boolean(c.rubric?.length), wordings: 1 + (c.rewordings?.length ?? 0), level: c.level ?? null, levelLabel: c.levelLabel ?? null }));
      }
      return json(res, 200, out);
    }

    if (route === "/api/run" && req.method === "POST") {
      if (current && current.run.status === "running") return json(res, 409, { error: "a run is already in progress" });
      if (marking?.running) return json(res, 409, { error: "answers are still being marked" });
      if (fixing?.running) return json(res, 409, { error: "pages are still being fixed" });
      const body = await readBody(req);
      const { config, error } = readConfig(body);
      if (error) return json(res, 400, { error });
      const run = await startRun(config);
      return json(res, 200, { id: run.id, total: run.total });
    }

    if (route === "/api/run/status") {
      if (!current) return json(res, 200, { idle: true });
      const { run } = current;
      return json(res, 200, {
        idle: false,
        id: run.id,
        status: run.status,
        done: run.done,
        total: run.total,
        currentStep: current.currentStep,
        elapsedMs: (run.finishedAt ? Date.parse(run.finishedAt) : Date.now()) - Date.parse(run.startedAt),
        stepMs: Date.now() - current.stepStartedAt,
        remaining: run.status === "running"
          ? timeLeft(current.plan, [run.results.map(timing), ...current.past], { done: run.done, stepMs: Date.now() - current.stepStartedAt })
          : { low: 0, high: 0 },
        unanswered: run.results.filter((r) => r.unanswered).length,
        lastResults: run.results.slice(-6).map((r) => ({
          model: r.model,
          battery: r.battery,
          caseId: r.caseId,
          effort: r.effort,
          repeat: r.repeat ?? 1,
          repetitions: r.repetitions ?? 1,
          score: r.score,
          gateFailed: Boolean(r.gateFailed),
          error: r.error ?? null,
        })),
      });
    }

    if (route === "/api/run/cancel" && req.method === "POST") {
      if (current) current.cancelled = true;
      return json(res, 200, { cancelled: true });
    }

    if (route === "/api/estimate" && req.method === "POST") {
      const { config, error } = readConfig(await readBody(req));
      if (error) return json(res, 400, { error });
      const { plan, runs, saved } = await planRun(config);
      const known = config.models.every((m) => runs.some((rows) => rows.some((r) => r.model === m)));
      return json(res, 200, { steps: plan.length, saved: saved.size, known, ...timeLeft(plan, [[], ...timingsOf(runs)]) });
    }

    if (route === "/api/runs") return json(res, 200, await listRuns({ activeRunId: current?.run?.id }));

    if (route === "/api/run/detail") {
      const id = url.searchParams.get("id");
      const run = id ? await loadRun(id, { activeRunId: current?.run?.id }) : current?.run ?? null;
      if (!run) return json(res, 404, { error: "run not found" });
      const humanScores = await loadHumanScores();
      const marked = { ...run, results: (run.results ?? []).map((r) => ({ ...r, unanswered: isUnanswered(r), finalScore: finalScore(r, humanScores) })) };
      return json(res, 200, { run: marked, summary: summarise(run.results || [], humanScores), humanScores, agreement: assessorAgreement(run.results ?? [], humanScores) });
    }

    if (route === "/api/assess" && req.method === "POST") {
      if (busy()) return json(res, 409, { error: "wait for the current run or marking to finish" });
      const body = await readBody(req);
      if (!["local", "jev"].includes(body.assessor)) return json(res, 400, { error: "assessor must be local or jev" });
      if (body.assessor === "local" && !body.model) return json(res, 400, { error: "pick a local model to do the marking" });
      if (body.assessor === "jev" && !process.env.TYPESAFE_API_KEY) return json(res, 400, { error: "set TYPESAFE_API_KEY and restart the server to use Jev" });
      const run = body.runId ? await loadRun(body.runId) : null;
      if (!run) return json(res, 404, { error: "run not found" });
      return json(res, 200, await startMarking({ ...body, run }));
    }

    if (route === "/api/assess/status") return json(res, 200, marking ?? { running: false });

    // Claude (or any outside marker) reads answers blind here and sends marks back.
    if (route === "/api/assess/pending") {
      const run = await loadRun(url.searchParams.get("runId"), { activeRunId: current?.run?.id });
      if (!run) return json(res, 404, { error: "run not found" });
      const { eligible, heldBack } = toMark(run, { assessor: "claude", includePrivate: url.searchParams.get("includePrivate") === "true" });
      const items = eligible.map((r) => ({ id: run.results.indexOf(r), prompt: r.prompt, answer: r.reply ?? "", criteria: r.rubric }));
      return json(res, 200, { runId: run.id, heldBack, items: items.sort(() => Math.random() - 0.5) });
    }

    if (route === "/api/assess/submit" && req.method === "POST") {
      if (busy()) return json(res, 409, { error: "wait for the current run or marking to finish" });
      const body = await readBody(req);
      const run = body.runId ? await loadRun(body.runId) : null;
      if (!run) return json(res, 404, { error: "run not found" });
      try {
        const assessor = body.assessor === "you" ? "you" : "claude";
        for (const { id, marks, version } of body.results ?? []) {
          const result = run.results[id];
          if (!result?.rubric?.length) throw new Error(`no answer to mark with id ${id}`);
          // Version 0 is the first attempt; 1 upwards are fixes.
          const target = version ? result.fixes?.[version - 1] : result;
          if (!target) throw new Error(`answer ${id} has no version ${version}`);
          target.assessment = summariseMarks(result.rubric, marks, assessor, body.model);
        }
      } catch (error) {
        return json(res, 400, { error: error.message });
      }
      await saveRun(run);
      return json(res, 200, { saved: body.results?.length ?? 0 });
    }

    if (route === "/api/fix" && req.method === "POST") {
      if (busy()) return json(res, 409, { error: "wait for the current job to finish" });
      const body = await readBody(req);
      const run = body.runId ? await loadRun(body.runId) : null;
      if (!run) return json(res, 404, { error: "run not found" });
      const clean = (list) => (Array.isArray(list) ? list.slice(0, 10).map((item) => String(item).slice(0, 300)) : []);
      const requests = (body.requests ?? [])
        .map(({ id, errors, failed }) => ({ result: run.results[id], errors: clean(errors), failed: clean(failed) }))
        .filter(({ result, errors, failed }) => result?.html && (result.fixes?.length ?? 0) < MAX_FIX_ROUNDS && (errors.length || failed.length));
      if (!requests.length) return json(res, 400, { error: "nothing to send back: no errors, or three rounds already used" });
      // Otherwise the first attempt would never get a score of its own.
      if (requests.some(({ result }) => !latest(result).assessment)) return json(res, 400, { error: "answer the yes/no questions for every page first, so this attempt is scored" });
      return json(res, 200, startFixes(run, requests));
    }

    if (route === "/api/fix/status") return json(res, 200, fixing ?? { running: false });

    if (route === "/api/draft" && req.method === "POST") {
      if (busy()) return json(res, 409, { error: "wait for the current job to finish" });
      const body = await readBody(req);
      if (!body.model || !String(body.examples ?? "").trim()) return json(res, 400, { error: "pick a model and paste at least one example" });
      try {
        return json(res, 200, await draftTest(body));
      } catch (error) {
        return json(res, 400, { error: error.message });
      } finally {
        await releaseAssessor({ assessor: "local", model: body.model });
      }
    }

    if (route === "/api/report") {
      const run = await loadRun(url.searchParams.get("id"), { activeRunId: current?.run?.id });
      if (!run) return json(res, 404, { error: "run not found" });
      const report = buildReport({ run, summary: summarise(run.results ?? [], await loadHumanScores()), suites: SUITES, sizes: await inventorySizes() });
      res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": 'attachment; filename="which-model.md"' });
      return res.end(report);
    }

    if (route === "/api/suites" && req.method === "GET") {
      return json(res, 200, Object.values(SUITES).map((s) => ({ ...s, editable: s.source === `benchmarks/local/${s.id}.json` })));
    }

    if (route === "/api/suites" || route === "/api/suites/reload") {
      if (current?.run.status === "running") return json(res, 409, { error: "wait for the run to finish" });
      try {
        if (route === "/api/suites/reload") await reloadSuites();
        else if (req.method === "POST") await saveJsonSuite(await readBody(req));
        else if (req.method === "DELETE") await deleteJsonSuite(url.searchParams.get("id"));
        else return json(res, 404, { error: "no such route" });
      } catch (error) {
        return json(res, 400, { error: error.message });
      }
      await reloadSuites();
      return json(res, 200, { suites: SUITE_META, errors: LOCAL_SUITE_ERRORS });
    }

    if (route === "/api/score" && req.method === "POST") {
      const body = await readBody(req);
      if (!body.key) return json(res, 400, { error: "key required" });
      const value = body.value === null ? null : Number(body.value);
      if (value !== null && (!Number.isFinite(value) || value < 0 || value > 1)) return json(res, 400, { error: "value must be between 0 and 1" });
      return json(res, 200, { scores: await saveHumanScore(body.key, value) });
    }

    if (route.startsWith("/api/")) return json(res, 404, { error: "no such route" });

    return await serveStatic(res, route);
  } catch (error) {
    return json(res, 500, { error: String(error.message ?? error) });
  }
});

await reconcileStaleRuns();

server.listen(PORT, "127.0.0.1", () => {
  console.log(`\n  ModelBench running at http://127.0.0.1:${PORT}`);
  console.log(`  Ollama expected at ${process.env.OLLAMA_HOST || "http://127.0.0.1:11434"}`);
  if (CONFIG_PATH) console.log(`  Reading model roles from ${CONFIG_PATH}`);
  console.log(`  Press Ctrl+C to stop.\n`);
});
