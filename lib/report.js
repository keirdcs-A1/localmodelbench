/** A one-page Markdown answer to "which model for which job?". */
import { median } from "./progress.js";

const seconds = (ms) => (ms ? (ms < 90000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60000)} min`) : "unknown");
const pct = (v) => (typeof v === "number" ? `${Math.round(v * 100)}%` : "not marked");
const gb = (bytes) => (bytes ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : "unknown");
/** Scores closer than this are treated as a tie on a test set this small. */
const CLOSE = 0.05;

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
        fixed: b.fixedScore,
        time: median(run.results.filter((r) => r.model === s.model && r.battery === battery).map((r) => r.wallMs)),
        size: sizes[s.model],
      };
    }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    if (!rows.length) continue;

    lines.push("", `## ${suites[battery]?.label ?? battery}`, "");
    // For choosing, a question left unanswered counts against the model.
    const overall = (r) => r.score * (r.cases ? (r.cases - r.unanswered) / r.cases : 1);
    const eligible = rows.filter((r) => !r.gates && typeof r.score === "number").sort((a, b) => overall(b) - overall(a));
    if (!eligible.length) {
      lines.push("No recommendation: every model either broke a rule or has no mark yet.");
    } else {
      const close = eligible.filter((r) => overall(eligible[0]) - overall(r) <= CLOSE);
      const pick = [...close].sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity))[0];
      lines.push(close.length > 1
        ? `**Use ${pick.model}.** ${close.length} models scored within 5 points of each other, so this is the quickest of them to answer.`
        : `**Use ${pick.model}.** It scored ${pct(pick.score)} without breaking a rule.`);
      if (pick.pending) lines.push(`${pick.pending} of its answers have no judgement mark yet, so this is provisional.`);
    }
    lines.push("", "| Model | Score | Rules broken | Unanswered | Typical time an answer | Size on disk |", "|---|---|---|---|---|---|");
    for (const r of rows) {
      lines.push(`| ${r.model} | ${pct(r.score)}${r.fixed !== undefined ? ` first shot, ${pct(r.fixed)} after fixing` : ""} | ${r.gates} | ${r.unanswered} | ${seconds(r.time)} | ${gb(r.size)} |`);
    }
    const broken = summary.flatMap((s) => s.gateFailures.filter((g) => g.battery === battery)
      .map((g) => `- ${s.model}, ${g.caseId}: ${(g.gates ?? []).join("; ")}`));
    if (broken.length) lines.push("", "Rules broken (read these answers before trusting the result):", "", ...broken);
  }
  lines.push("", "_A small test set points to a shortlist. Check the winner on your real work before relying on it._", "", "Made with localmodelbench.", "");
  return lines.join("\n");
}
