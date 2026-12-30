/** A one-page Markdown answer to "which model for which job?". */
import { median } from "./progress.js";
import { tooClose } from "./stats.js";

const seconds = (ms) => (ms ? (ms < 90000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60000)} min`) : "unknown");
const pct = (v) => (typeof v === "number" ? `${Math.round(v * 100)}%` : "not marked");
const gb = (bytes) => (bytes ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : "unknown");
/** "93% (69 to 99%)" */
const withRange = (score, range) => (range ? `${pct(score)} (${Math.round(range[0] * 100)} to ${pct(range[1])})` : pct(score));

/** How far each model got up each ladder, and which got furthest. */
function ladderLines(rows) {
  const lines = ["Each job gets harder in steps. A model holds a level when it passed every attempt there and at every level below."];
  const entries = rows.flatMap((r) => r.ladders.map((ladder) => ({ ...ladder, model: r.model })));
  if (entries.every((e) => e.levels.every((l) => l.attempts === 1))) {
    lines.push("Each level was tried once, so a gap of one level may be luck. Three repeats give a firmer answer.");
  }
  const several = new Set(entries.map((e) => e.effort)).size > 1;
  for (const key of new Set(entries.map((e) => e.ladder))) {
    const climbers = entries.filter((e) => e.ladder === key).sort((a, b) => b.holds - a.holds);
    const top = Math.max(...climbers.map((e) => e.levels.length));
    const leaders = climbers.filter((e) => e.holds === climbers[0].holds);
    lines.push("", `### ${climbers[0].label}`, "");
    if (climbers.length > 1) {
      lines.push(climbers[0].holds === 0 ? "No model held the first level."
        : leaders.length > 1 ? `${leaders.length} models tie at level ${climbers[0].holds} of ${top}.`
        : `**${leaders[0].model} got furthest**, to level ${leaders[0].holds} of ${top}.`, "");
    }
    lines.push("| Model | Holds to | Breaks at |", "|---|---|---|");
    for (const e of climbers) {
      const next = e.levels[e.holds];
      const how = next ? `level ${next.level}: ${next.label} (${next.attempts > 1 ? `passed ${next.passed} of ${next.attempts}` : `scored ${pct(next.score)}`})` : "did not break";
      lines.push(`| ${e.model}${several ? `, effort ${e.effort}` : ""} | ${e.holds} of ${e.levels.length} | ${how} |`);
    }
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
        fixed: b.fixedScore,
        time: median(run.results.filter((r) => r.model === s.model && r.battery === battery).map((r) => r.wallMs)),
        size: sizes[s.model],
      };
    }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    if (!rows.length) continue;

    lines.push("", `## ${suites[battery]?.label ?? battery}`, "");
    if (rows.some((r) => r.ladders)) {
      lines.push(...ladderLines(rows.filter((r) => r.ladders)));
      continue;
    }
    // For choosing, a question left unanswered counts against the model.
    const overall = (r) => r.score * (r.cases ? (r.cases - r.unanswered) / r.cases : 1);
    const eligible = rows.filter((r) => !r.gates && typeof r.score === "number").sort((a, b) => overall(b) - overall(a));
    if (!eligible.length) {
      lines.push("No recommendation: no model has both kept every rule and been marked.");
    } else if (overall(eligible[0]) < 0.5) {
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
    lines.push("", "| Model | Score (likely range) | Passed every time | Rules broken | Unanswered | Typical time an answer | Size on disk |", "|---|---|---|---|---|---|---|");
    for (const r of rows) {
      lines.push(`| ${r.model} | ${withRange(r.score, r.range)}${r.fixed !== undefined ? ` first shot, ${pct(r.fixed)} after fixing` : ""} | ${r.everyTime} of ${r.questions} | ${r.gates} | ${r.unanswered} | ${seconds(r.time)} | ${gb(r.size)} |`);
    }
    const broken = summary.flatMap((s) => s.gateFailures.filter((g) => g.battery === battery)
      .map((g) => `- ${s.model}, ${g.caseId}: ${(g.gates ?? []).join("; ")}`));
    if (broken.length) lines.push("", "Rules broken (read these answers before trusting the result):", "", ...broken);
  }
  lines.push("", "_The likely range is where the score could land with other questions of the same sort. Overlapping ranges mean the gap may be luck._", "", "_A small test set points to a shortlist. Check the winner on your real work before relying on it._", "", "Made with localmodelbench.", "");
  return lines.join("\n");
}
