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

/** Average time per answer, grouped by model unless told otherwise. */
export function timePerModel(results, keyOf = (r) => r.model) {
  const groups = {};
  for (const r of results) if (r.wallMs > 0) (groups[keyOf(r)] ??= []).push(r.wallMs);
  return Object.fromEntries(Object.entries(groups).map(([key, times]) => [key, Math.round(mean(times))]));
}

/**
 * Time left for the steps not yet finished. A model already timed on this suite
 * in this run uses that, then its time on anything in this run, then past runs,
 * then this run's average, then a guess. `done` counts skipped steps too.
 */
export function remainingMs(plan, results, past = {}, stepMs = 0, done = results.length) {
  const suiteKey = (r) => `${r.model}|${r.battery}`;
  const bySuite = timePerModel(results, suiteKey);
  const now = timePerModel(results);
  const overall = mean(results.map((r) => r.wallMs).filter((v) => v > 0)) ?? DEFAULT_MS;
  const expected = (step) => bySuite[suiteKey(step)] ?? now[step.model] ?? past[step.model] ?? overall;
  const left = plan.slice(done);
  const total = left.reduce((sum, step) => sum + expected(step), 0);
  // Count the time already spent on the current answer, without going below zero for it.
  return Math.round(total - (left.length ? Math.min(stepMs, expected(left[0])) : 0));
}
