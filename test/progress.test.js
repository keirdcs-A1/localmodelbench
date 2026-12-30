import "./helpers/isolate.js";
import test from "node:test";
import assert from "node:assert/strict";

import { median, remainingMs, timePerModel } from "../lib/progress.js";
import { buildReport } from "../lib/report.js";

test("time left uses each model's own pace, then past runs", () => {
  const plan = [{ model: "a" }, { model: "a" }, { model: "b" }];
  const done = [{ model: "a", wallMs: 10000 }];
  assert.equal(remainingMs(plan, done, { b: 50000 }), 60000);
  assert.equal(remainingMs(plan, done, { b: 50000 }, 4000), 56000);
  assert.equal(remainingMs(plan, done, {}), 20000);
  assert.deepEqual(timePerModel(done), { a: 10000 });
  assert.equal(median([3, 1, 2]), 2);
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
