/** A one-page Markdown answer to "which model for which job?". */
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
        speed: s.tokensPerSecond,
        size: sizes[s.model],
      };
    }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    if (!rows.length) continue;

    lines.push("", `## ${suites[battery]?.label ?? battery}`, "");
    const eligible = rows.filter((r) => !r.gates && typeof r.score === "number");
    if (!eligible.length) {
      lines.push("No recommendation: every model either broke a rule or has no mark yet.");
    } else {
      const close = eligible.filter((r) => eligible[0].score - r.score <= CLOSE);
      const pick = [...close].sort((a, b) => (b.speed ?? 0) - (a.speed ?? 0))[0];
      lines.push(close.length > 1
        ? `**Use ${pick.model}.** ${close.length} models scored within 5 points of each other, so this is the fastest of them.`
        : `**Use ${pick.model}.** It scored ${pct(pick.score)} without breaking a rule.`);
      if (pick.pending) lines.push(`${pick.pending} of its answers have no judgement mark yet, so this is provisional.`);
    }
    lines.push("", "| Model | Score | Rules broken | Unanswered | Tokens a second | Size on disk |", "|---|---|---|---|---|---|");
    for (const r of rows) {
      lines.push(`| ${r.model} | ${pct(r.score)} | ${r.gates} | ${r.unanswered} | ${r.speed ? r.speed.toFixed(1) : "unknown"} | ${gb(r.size)} |`);
    }
  }
  lines.push("", "_A small test set points to a shortlist. Check the winner on your real work before relying on it._", "", "Made with localmodelbench.", "");
  return lines.join("\n");
}
