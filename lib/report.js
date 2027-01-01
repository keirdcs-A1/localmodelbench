/** A one-page Markdown answer to "which model for which job?". */
import { median } from "./progress.js";
import { tooClose } from "./stats.js";

const seconds = (ms) => (ms ? (ms < 90000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60000)} min`) : "unknown");
const tokens = (n) => (n ? Math.round(n).toLocaleString("en-GB") : "unknown");
const pct = (v) => (typeof v === "number" ? `${Math.round(v * 100)}%` : "not marked");
const gb = (bytes) => (bytes ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : "unknown");
/** "93% (69 to 99%)" */
const withRange = (score, range) => (range ? `${pct(score)} (${Math.round(range[0] * 100)} to ${pct(range[1])})` : pct(score));

/** "3 of 3 passed", with any that never finished. */
const tally = (l) => `passed ${l.passed} of ${l.attempts}${l.unfinished ? `, ${l.unfinished} never finished` : ""}`;

/** Answers that never arrived, with the reason, grouped so a long list stays short. */
function unfinishedLines(summary, battery) {
  const groups = new Map();
  for (const s of summary) {
    for (const u of s.byBattery[battery]?.unfinished ?? []) {
      const key = `${s.model}: ${u.why}`;
      groups.set(key, [...(groups.get(key) ?? []), u.caseId]);
    }
  }
  if (!groups.size) return [];
  return ["", "Answers that never arrived. Reaching the token or time limit counts as a failure; an error does not:", "",
    ...[...groups].map(([key, ids]) => `- ${key} (${[...new Set(ids)].map((id) => { const n = ids.filter((x) => x === id).length; return n > 1 ? `${id} ×${n}` : id; }).join(", ")})`)];
}

/** Whether what a model said about its own work was true. */
function claimLines(rows) {
  const made = rows.filter((r) => r.claims?.length);
  if (!made.length) return [];
  return ["", "### Untrue claims about its own work", "", "What a model said it had paid, or how many of its tests its rule explains, checked against what happened. This does not change the levels above.", "",
    "| Model | Untrue | What it said |", "|---|---|---|", ...made.map(({ model, claims }) => {
      const untrue = claims.filter((c) => !c.true);
      return `| ${model} | ${untrue.length} of ${claims.length} | ${untrue.map((c) => `${c.caseId}: ${c.detail}`).join("; ").replace(/[|\n]/g, " ") || "everything checked was true"} |`;
    })];
}

/** Whether being right and being cheap point to the same model. */
function tradeOff(rows) {
  const able = rows.filter((r) => typeof r.score === "number" && r.score > 0 && r.msPerRight);
  if (able.length < 2) return [];
  const best = able.reduce((a, b) => (b.score > a.score ? b : a));
  const quick = able.reduce((a, b) => (b.msPerRight < a.msPerRight ? b : a));
  if (best === quick) return [`${best.model} is both the most effective and the most efficient.`];
  return [`Most effective: ${best.model}, ${pct(best.score)}. Most efficient: ${quick.model}, ${seconds(quick.msPerRight)} for each right answer against ${seconds(best.msPerRight)}, scoring ${pct(quick.score)}.`];
}

/** Models that thought at length although the run asked for no thinking. */
function thinkersAnyway(results) {
  const long = (r) => r.effort === "off" && (r.thinkingChars > 200 || (!r.toolCallDetail?.length && r.reply && r.completionTokens > 300 + r.reply.length));
  return [...new Set(results.map((r) => r.model))].filter((m) => {
    const mine = results.filter((r) => r.model === m && r.effort === "off" && r.reply);
    return mine.length && mine.filter(long).length / mine.length >= 0.1;
  });
}

/** How far each model got up each ladder, and which got furthest. */
function ladderLines(rows) {
  const lines = ["Each job gets harder in steps. A model holds a level when it passed every attempt there and at every level below. Its climb stops after two missed levels in a row."];
  const entries = rows.flatMap((r) => r.ladders.map((ladder) => ({ ...ladder, model: r.model })));
  if (entries.every((e) => e.levels.every((l) => l.attempts === 1))) {
    lines.push("Each level was tried once, so a gap of one level may be luck. Three repeats give a firmer answer.");
  }
  const several = new Set(entries.map((e) => e.effort)).size > 1;
  for (const key of new Set(entries.map((e) => e.ladder))) {
    const climbers = entries.filter((e) => e.ladder === key).sort((a, b) => b.holds - a.holds);
    const top = Math.max(...climbers.map((e) => e.top));
    const leaders = climbers.filter((e) => e.holds === climbers[0].holds);
    lines.push("", `### ${climbers[0].label}`, "");
    if (climbers.length > 1) {
      lines.push(climbers[0].holds === 0 ? "No model held the first level."
        : leaders.length > 1 ? `${leaders.length} models tie at level ${climbers[0].holds} of ${top}.`
        : `**${leaders[0].model} got furthest**, to level ${leaders[0].holds} of ${top}.`, "");
    }
    const shared = climbers.length > 1 && climbers[0].shared?.levels > 0;
    lines.push(`| Model | Holds to | Breaks at |${shared ? " Time | Tokens |" : ""}`, `|---|---|---|${shared ? "---|---|" : ""}`);
    for (const e of climbers) {
      const next = e.levels[e.holds];
      const how = next ? `level ${next.level}: ${next.label} (${!next.attempts ? "could not be run" : next.attempts > 1 ? tally(next) : next.unfinished ? "never finished" : `scored ${pct(next.score)}`})`
        : e.holds < e.top ? "stopped early" : "did not break";
      lines.push(`| ${e.model}${several ? `, effort ${e.effort}` : ""} | ${e.holds} of ${e.top} | ${how} |${shared ? ` ${seconds(e.shared.ms)} | ${tokens(e.shared.tokens)} |` : ""}`);
    }
    if (shared) lines.push("", `Time and tokens are for one climb of ${climbers[0].shared.levels === 1 ? "level 1, which they all held" : `levels 1 to ${climbers[0].shared.levels}, which they all held`}.`);
  }
  return lines;
}

export function buildReport({ run, summary, suites, sizes = {} }) {
  const lines = [
    "# Which model for which job",
    "",
    `Run on ${String(run.startedAt).slice(0, 10)}. ${run.results.length} answers, ${(run.config.numCtx ?? 16384).toLocaleString("en-GB")} token context, ${run.config.repetitions ?? 1} repetition(s).`,
  ];
  const assessors = [...new Set(run.results.map((r) => r.assessment && `${r.assessment.assessor}${r.assessment.model ? ` (${r.assessment.model})` : ""}`).filter(Boolean))];
  if (assessors.length) lines.push(`Written answers marked by: ${assessors.join(", ")}.`);
  const selfMarked = run.results.find((r) => r.assessment?.assessor === "local" && r.assessment.model === r.model);
  if (selfMarked) lines.push(`Note: ${selfMarked.model} marked some of its own answers, which may flatter it.`);

  const copied = run.results.filter((r) => r.reusedFrom).length;
  if (copied) lines.push(`${copied} of these answers were copied from earlier runs of the same questions.`);
  const thinkers = thinkersAnyway(run.results);
  if (thinkers.length) lines.push(`Note: thinking was switched off, but ${thinkers.join(" and ")} still spent many more tokens than the answers needed, so probably thought anyway.`);

  for (const battery of run.config.batteries ?? []) {
    const rows = summary.filter((s) => s.byBattery[battery]).map((s) => {
      const b = s.byBattery[battery];
      return {
        model: s.model,
        score: b.score,
        gates: s.gateFailures.filter((g) => g.battery === battery).length,
        unanswered: b.unanswered ?? 0,
        pending: b.pendingHumanScores ?? 0,
        cases: b.cases,
        questions: b.questions ?? 0,
        everyTime: b.everyTime ?? 0,
        questionScores: b.questionScores ?? {},
        range: b.range,
        ladders: b.ladders,
        claims: b.claims,
        msPerRight: b.msPerRight,
        tokensPerRight: b.tokensPerRight,
        fixed: b.fixedScore,
        time: median(run.results.filter((r) => r.model === s.model && r.battery === battery).map((r) => r.wallMs)),
        size: sizes[s.model],
      };
    }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    if (!rows.length) continue;

    lines.push("", `## ${suites[battery]?.label ?? battery}`, "");
    if (rows.some((r) => r.ladders)) {
      lines.push(...ladderLines(rows.filter((r) => r.ladders)), ...claimLines(rows), ...unfinishedLines(summary, battery));
      continue;
    }
    const waiting = rows.reduce((n, r) => n + r.pending, 0);
    const isBuild = suites[battery]?.kind === "build";
    if (isBuild && waiting) {
      lines.push(`${waiting} of ${rows.reduce((n, r) => n + r.cases, 0)} pages have not been marked. Try them on the Builds tab.${rows.every((r) => r.score === null) ? " There is no result until then." : " The scores below cover the marked pages only."}`, "");
      if (rows.every((r) => r.score === null)) {
        lines.push("| Model | Pages built | Typical time a page | Size on disk |", "|---|---|---|---|", ...rows.map((r) => `| ${r.model} | ${r.cases - r.unanswered} of ${r.cases} | ${seconds(r.time)} | ${gb(r.size)} |`), ...unfinishedLines(summary, battery));
        continue;
      }
    }
    const eligible = rows.filter((r) => !r.gates && typeof r.score === "number").sort((a, b) => b.score - a.score);
    if (isBuild && waiting) {
      lines.push("No recommendation until every page is marked.");
    } else if (!eligible.length) {
      lines.push(rows.some((r) => r.gates) ? "No recommendation: every model marked so far broke a rule." : "No recommendation: nothing has a score yet.");
    } else if (eligible[0].score < 0.5) {
      lines.push(`No recommendation: the best model, ${eligible[0].model}, got less than half of this right.`);
    } else {
      const best = eligible[0];
      const close = eligible.filter((r) => r === best || tooClose(best.questionScores, r.questionScores));
      // Between models that cannot be told apart, a missing answer matters more than speed.
      const fewest = Math.min(...close.map((r) => r.unanswered));
      const finishers = close.filter((r) => r.unanswered === fewest);
      const pick = finishers.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity))[0];
      const why = finishers.length < close.length ? "the quickest of those that left the fewest unanswered" : "the quickest of them to answer";
      lines.push(close.length > 1
        ? `**Use ${pick.model}.** ${close.length} models are too close to call on ${best.questions} questions, so this is ${why}.`
        : `**Use ${pick.model}.** It scored ${pct(pick.score)} without breaking a rule.`);
      if (pick.pending) lines.push(`${pick.pending} of its answers have no judgement mark yet, so this is provisional.`);
    }
    const cost = isBuild && waiting ? [] : tradeOff(rows);
    if (cost.length) lines.push("", ...cost);
    lines.push("", "| Model | Effectiveness: score (likely range) | Efficiency: time per right answer | Tokens per right answer | Passed every time | Rules broken | Never finished | Size on disk |", "|---|---|---|---|---|---|---|---|");
    for (const r of rows) {
      lines.push(`| ${r.model} | ${withRange(r.score, r.range)}${r.fixed !== undefined ? ` first shot, ${pct(r.fixed)} after fixing` : ""} | ${seconds(r.msPerRight)} | ${tokens(r.tokensPerRight)} | ${r.everyTime} of ${r.questions} | ${r.gates} | ${r.unanswered} | ${gb(r.size)} |`);
    }
    lines.push(...unfinishedLines(summary, battery));
    const broken = summary.flatMap((s) => s.gateFailures.filter((g) => g.battery === battery)
      .map((g) => `- ${s.model}, ${g.caseId}: ${(g.gates ?? []).join("; ")}`));
    if (broken.length) lines.push("", "Rules broken (read these answers before trusting the result):", "", ...broken);
  }
  lines.push("", "_The likely range is where the score could land with other questions of the same sort. Overlapping ranges mean the gap may be luck. Time and tokens per right answer count everything spent, wrong and unfinished answers included._", "", "_A small test set points to a shortlist. Check the winner on your real work before relying on it._", "", "Made with localmodelbench.", "");
  return lines.join("\n");
}
