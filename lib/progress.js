/** How long a run is likely to take, from what has been timed so far. */

/** Used when a model has never been timed. */
export const DEFAULT_MS = 30000;

export function median(values) {
  const sorted = values.filter((v) => typeof v === "number" && v > 0).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

/** Average time per answer for each model. */
export function timePerModel(results) {
  const byModel = {};
  for (const r of results) if (r.wallMs > 0) (byModel[r.model] ??= []).push(r.wallMs);
  return Object.fromEntries(Object.entries(byModel).map(([model, times]) => [model, Math.round(mean(times))]));
}

/**
 * Time left for the steps not yet finished. A model already timed in this run
 * uses that; otherwise past runs, then this run's average, then a guess.
 */
export function remainingMs(plan, results, past = {}, stepMs = 0) {
  const now = timePerModel(results);
  const overall = mean(results.map((r) => r.wallMs).filter((v) => v > 0)) ?? DEFAULT_MS;
  const expected = (step) => now[step.model] ?? past[step.model] ?? overall;
  const left = plan.slice(results.length);
  const total = left.reduce((sum, step) => sum + expected(step), 0);
  // Count the time already spent on the current answer, without going below zero for it.
  return Math.round(total - (left.length ? Math.min(stepMs, expected(left[0])) : 0));
}
