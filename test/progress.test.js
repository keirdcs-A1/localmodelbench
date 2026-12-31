import "./helpers/isolate.js";
import test from "node:test";
import assert from "node:assert/strict";

import { median, timeLeft } from "../lib/progress.js";
import { buildReport } from "../lib/report.js";

test("time left uses each question's own past time, then the model's pace", () => {
  const plan = ["a1", "a2", "b1"].map((caseId) => ({ model: caseId[0], battery: "coding", caseId, effort: "off" }));
  const took = (caseId, wallMs) => ({ ...plan.find((s) => s.caseId === caseId), wallMs });
  const now = [took("a1", 10000)];
  assert.deepEqual(timeLeft(plan, [now, [took("b1", 50000)]], { done: 1 }), { low: 60000, high: 60000 });
  assert.equal(timeLeft(plan, [now, [took("b1", 50000)]], { done: 1, stepMs: 4000 }).high, 56000);
  assert.equal(timeLeft(plan, [now, [took("a2", 1000), took("b1", 50000)], [took("a2", 7000)]], { done: 1 }).high, 51000, "newest past run wins");
  assert.equal(timeLeft(plan, [[]]).high, 90000, "a guess when nothing has been timed");
  assert.equal(median([3, 1, 2]), 2);
});

test("a climb is timed as a range: where the model is likely to stop, and the whole ladder", () => {
  const step = (level) => ({ model: "m", battery: "limits", caseId: `x-${level}`, effort: "off", ladder: "x", level, ladderTop: 6 });
  const plan = [1, 2, 3, 4, 5, 6].map(step);
  const took = (level, missed) => ({ ...step(level), wallMs: 1000, missed });
  // Broke at levels 2 and 3, so it should end there again. Untried levels each cost half as much again.
  assert.deepEqual(timeLeft(plan, [[], [took(1, false), took(2, true), took(3, true)]]), { low: 3000, high: 3000 + 1500 + 2250 + 3375 });
  // Never broke, so it is expected to get two levels further.
  assert.equal(timeLeft(plan, [[], [took(1, false), took(2, false)]]).low, 2000 + 1500 + 2250);
  // Climbing past its old breaking point, this run counts for more.
  assert.equal(timeLeft(plan, [[1, 2, 3].map((l) => took(l, false)), [took(1, false), took(2, true), took(3, true)]], { done: 3 }).low, 1500 + 2250);
});

test("the report does not recommend a quick model that left questions unanswered", () => {
  const row = (model, unanswered) => ({ model, gateFailures: [], byBattery: { coding: { score: 1, cases: 10, unanswered } } });
  const report = buildReport({
    run: { startedAt: "2026-12-30", config: { batteries: ["coding"] }, results: [
      { model: "quick-but-gappy", battery: "coding", wallMs: 1000 }, { model: "steady", battery: "coding", wallMs: 9000 }] },
    summary: [row("quick-but-gappy", 3), row("steady", 0)],
    suites: {},
  });
  assert.match(report, /Use steady\./);
});
