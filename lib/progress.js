/** How long a run is likely to take, from what has been timed so far. */

import { ATTEMPT_TOKENS, overLimit } from "./unfinished.js";

/** Used when nothing like it has been timed. A web page takes far longer. */
const DEFAULT_MS = 30000;
const DEFAULT_PAGE_MS = 5 * 60000;
/** Each ladder level is guessed to take this much longer than the one below. */
const PER_LEVEL = 1.5;
/** Guesses about untried levels stop here, or a tall ladder runs away with it. */
const LONGEST_GUESS = 25 * 60000;
/** A model that has not broken yet is expected to get at least this much further. */
const FURTHER = 2;

export function median(values) {
  const sorted = values.filter((v) => typeof v === "number" && v > 0).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

/** The part of a saved answer that matters for timing. One that would now hit the limit is scaled down to it. */
export const timing = (r) => ({
  model: r.model, battery: r.battery, caseId: r.caseId, effort: r.effort, ladder: r.ladder, level: r.level, wallMs: overLimit(r) ? (r.wallMs * ATTEMPT_TOKENS) / r.completionTokens : r.wallMs,
  missed: typeof r.score === "number" ? overLimit(r) || r.score < (r.passAt ?? 0.95) : true,
});

/** How far up a ladder these attempts suggest a model will get, or null if there are none. */
function likelyTop(rows) {
  const levels = new Map();
  for (const r of rows) levels.set(r.level, levels.get(r.level) || r.missed);
  if (!levels.size) return null;
  const broke = [...levels.keys()].filter((l) => levels.get(l) && levels.get(l - 1));
  return broke.length ? { level: Math.min(...broke), broke: true } : { level: Math.max(...levels.keys()) + FURTHER, broke: false };
}

/**
 * Time for the steps of a plan not yet finished, as `low` and `high`. High is
 * every level of every ladder. Low has each climb ending where the model broke
 * before, or a couple of levels past the furthest it has been.
 *
 * `runs` lists timings from runs, this one first and then newest to oldest. Each
 * question uses the newest run that timed it on that model. `done` counts skipped
 * steps too, and `stepMs` is the time already spent on the current answer.
 */
export function timeLeft(plan, runs, { done = 0, stepMs = 0 } = {}) {
  const [now = [], ...past] = runs.map((rows) => rows.filter((r) => r.wallMs > 0));
  const newest = (match) => {
    for (const rows of [now, ...past]) {
      const found = rows.filter(match);
      if (found.length) return found;
    }
    return [];
  };
  const average = (match) => mean(newest(match).map((r) => r.wallMs));
  const memory = new Map();
  const remember = (key, work) => {
    if (!memory.has(key)) memory.set(key, work());
    return memory.get(key);
  };

  function guess(step) {
    if (step.reused) return 0;
    const mine = (r) => r.model === step.model;
    const same = (r) => mine(r) && r.battery === step.battery && r.caseId === step.caseId;
    const timed = average((r) => same(r) && r.effort === step.effort) ?? average(same);
    if (timed) return timed;
    if (step.ladder) {
      const lower = newest((r) => mine(r) && r.ladder === step.ladder && r.level < step.level);
      if (lower.length) {
        const level = Math.max(...lower.map((r) => r.level));
        const from = mean(lower.filter((r) => r.level === level).map((r) => r.wallMs));
        return Math.max(from, Math.min(LONGEST_GUESS, from * PER_LEVEL ** (step.level - level)));
      }
    }
    if (step.suiteKind === "build") return average((r) => mine(r) && r.battery === step.battery) ?? DEFAULT_PAGE_MS;
    return average((r) => mine(r) && r.battery === step.battery) ?? average(mine) ?? average(() => true) ?? DEFAULT_MS;
  }
  const expected = (step) => remember(`${step.model}|${step.battery}|${step.caseId}|${step.effort}|${step.reused}`, () => guess(step));

  /** The level a climb is likely to end on. */
  const top = (step) => remember(`top|${step.model}|${step.ladder}|${step.effort}`, () => {
    const mine = (r) => r.model === step.model && r.ladder === step.ladder;
    const here = likelyTop(now.filter((r) => mine(r) && r.effort === step.effort));
    const before = likelyTop(past.find((rows) => rows.some(mine))?.filter(mine) ?? []);
    if (here?.broke) return here.level;
    return Math.max(here?.level ?? 0, before?.level ?? 0) || Math.ceil((step.ladderTop ?? 1) / 2);
  });

  const left = plan.slice(done);
  const spent = left.length ? Math.min(stepMs, expected(left[0])) : 0;
  const total = (steps) => Math.max(0, Math.round(steps.reduce((sum, step) => sum + expected(step), 0) - spent));
  return { low: total(left.filter((step, i) => i === 0 || !step.ladder || step.level <= top(step))), high: total(left) };
}
