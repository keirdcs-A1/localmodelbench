/**
 * How much a score can be trusted. A question is the unit throughout: asking
 * the same question five times is not the same as asking five questions.
 */
const Z = 1.96; // 95%

/** An answer this good counts as passed. Allows one slip in a long list of rules. */
export const PASS = 0.95;

/** 95% range for a score averaged over n questions (Wilson interval). */
export function scoreRange(score, n) {
  if (typeof score !== "number" || !n) return null;
  const z2 = Z * Z;
  const centre = (score + z2 / (2 * n)) / (1 + z2 / n);
  const half = (Z * Math.sqrt((score * (1 - score)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** Fewer shared questions than this can never separate two models. */
const FEWEST = 5;

/**
 * Whether two models are too close to call, comparing them question by question.
 * Both arguments map a question to the model's average score on it.
 */
export function tooClose(a, b) {
  const shared = Object.keys(a).filter((key) => key in b);
  if (shared.length < FEWEST) return true;
  const gaps = shared.map((key) => a[key] - b[key]);
  const mean = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
  const variance = gaps.reduce((sum, gap) => sum + (gap - mean) ** 2, 0) / (gaps.length - 1);
  return Math.abs(mean) <= Z * Math.sqrt(variance / gaps.length);
}
