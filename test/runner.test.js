import { queueChatReply, setChatDelay } from "./helpers/isolate.js";
import test from "node:test";
import assert from "node:assert/strict";

import { chat } from "../lib/ollama.js";
import { executePlan, buildPlan, summarise, SUITES, TIERS, EFFORTS } from "../lib/runner.js";

/* ------------------------- original test ------------------------- */

test("plan fixes context and expands repetitions", () => {
  const easyCases = SUITES.coding.cases.filter((testCase) => testCase.tier === "easy").length;
  const plan = buildPlan({
    models: ["model-a"],
    batteries: ["coding"],
    tiers: ["easy"],
    efforts: ["default"],
    repetitions: 3,
    numCtx: 8192,
  });
  assert.equal(plan.length, easyCases * 3);
  assert.ok(plan.every((step) => step.numCtx === 8192));
  assert.deepEqual([...new Set(plan.map((step) => step.repeat))], [1, 2, 3]);
});

/* ------------------------- buildPlan ------------------------- */

test("buildPlan: applies default options repetitions = 1 and numCtx = 16384", () => {
  const plan = buildPlan({
    models: ["test-model"],
    batteries: ["coding"],
    tiers: ["easy"],
    efforts: ["default"],
  });

  assert.ok(plan.length > 0);
  assert.ok(plan.every((step) => step.repetitions === 1), "Default repetitions should be 1");
  assert.ok(plan.every((step) => step.repeat === 1), "Default repeat index should be 1");
  assert.ok(plan.every((step) => step.numCtx === 16384), "Default numCtx should be 16384");
});

test("buildPlan: repetitions: 3 expands each test case into 3 steps with repeat: 1, 2, 3 and repetitions: 3", () => {
  const plan = buildPlan({
    models: ["model-x"],
    batteries: ["coding"],
    tiers: ["easy"],
    efforts: ["default"],
    repetitions: 3,
  });

  const caseIds = [...new Set(plan.map((step) => step.caseId))];
  assert.ok(caseIds.length > 0);

  for (const id of caseIds) {
    const stepsForCase = plan.filter((step) => step.caseId === id);
    assert.equal(stepsForCase.length, 3);
    assert.deepEqual(
      stepsForCase.map((s) => s.repeat),
      [1, 2, 3],
    );
    assert.ok(stepsForCase.every((s) => s.repetitions === 3));
  }
});

test("buildPlan: context window passes through to each step", () => {
  const plan8k = buildPlan({
    models: ["model-x"],
    batteries: ["coding"],
    tiers: ["easy"],
    efforts: ["default"],
    numCtx: 8192,
  });
  assert.ok(plan8k.every((step) => step.numCtx === 8192));

  const plan64k = buildPlan({
    models: ["model-x"],
    batteries: ["coding"],
    tiers: ["easy"],
    efforts: ["default"],
    numCtx: 65536,
  });
  assert.ok(plan64k.every((step) => step.numCtx === 65536));
});

test("buildPlan: multi-dimensional cross-product expands correctly", () => {
  const models = ["model-alpha", "model-beta"];
  const batteries = ["coding", "general"];
  const tiers = ["easy", "hard"];
  const efforts = ["default", "high"];
  const repetitions = 2;

  const plan = buildPlan({
    models,
    batteries,
    tiers,
    efforts,
    repetitions,
  });

  const codingCases = SUITES.coding.cases.filter((c) => tiers.includes(c.tier)).length;
  const generalCases = SUITES.general.cases.filter((c) => tiers.includes(c.tier)).length;
  const totalMatchingCases = codingCases + generalCases;

  const expectedTotalSteps = models.length * totalMatchingCases * efforts.length * repetitions;
  assert.equal(plan.length, expectedTotalSteps);
});

test("buildPlan: model grouping invariant ensures steps for model 1 are strictly contiguous before model 2", () => {
  const plan = buildPlan({
    models: ["model-one", "model-two"],
    batteries: ["coding", "general"],
    tiers: ["easy", "medium"],
    efforts: ["default", "high"],
    repetitions: 2,
  });

  assert.ok(plan.length > 0);

  let switchedToSecondModel = false;
  for (const step of plan) {
    if (step.model === "model-two") {
      switchedToSecondModel = true;
    }
    if (switchedToSecondModel) {
      assert.equal(
        step.model,
        "model-two",
        "Model 1 step appeared after switching to Model 2; grouping invariant violated",
      );
    } else {
      assert.equal(step.model, "model-one");
    }
  }
});

test("buildPlan: suite kind attribution correctly assigns tool-calling, coding, general suite kinds", () => {
  const plan = buildPlan({
    models: ["model-test"],
    batteries: ["coding", "tool-calling", "general"],
    tiers: ["easy"],
    efforts: ["default"],
  });

  const codingSteps = plan.filter((s) => s.battery === "coding");
  assert.ok(codingSteps.length > 0);
  assert.ok(codingSteps.every((s) => s.suiteKind === "coding"));

  const toolSteps = plan.filter((s) => s.battery === "tool-calling");
  assert.ok(toolSteps.length > 0);
  assert.ok(toolSteps.every((s) => s.suiteKind === "tool-calling"));

  const generalSteps = plan.filter((s) => s.battery === "general");
  assert.ok(generalSteps.length > 0);
  assert.ok(generalSteps.every((s) => s.suiteKind === "general"));
});

test("buildPlan: edge cases return empty array or ignore unknown battery", () => {
  // Empty models
  assert.deepEqual(
    buildPlan({ models: [], batteries: ["coding"], tiers: ["easy"], efforts: ["default"] }),
    [],
  );

  // Empty batteries
  assert.deepEqual(
    buildPlan({ models: ["m1"], batteries: [], tiers: ["easy"], efforts: ["default"] }),
    [],
  );

  // Empty tiers
  assert.deepEqual(
    buildPlan({ models: ["m1"], batteries: ["coding"], tiers: [], efforts: ["default"] }),
    [],
  );

  // Empty efforts
  assert.deepEqual(
    buildPlan({ models: ["m1"], batteries: ["coding"], tiers: ["easy"], efforts: [] }),
    [],
  );

  // Unknown battery name ignored safely
  const planUnknown = buildPlan({
    models: ["m1"],
    batteries: ["non_existent_battery_xyz"],
    tiers: ["easy"],
    efforts: ["default"],
  });
  assert.deepEqual(planUnknown, []);
});

/* ------------------------- summarise ------------------------- */

test("summarise: aggregates results across repetitions and calculates per-battery and per-tier scores", () => {
  const results = [
    {
      model: "model-a",
      battery: "coding",
      tier: "easy",
      effort: "default",
      caseId: "case-1",
      repeat: 1,
      repetitions: 2,
      score: 1.0,
      wallMs: 100,
      tokensPerSecond: 20,
      loadMs: 10,
      totalMs: 100,
      completionTokens: 50,
      gateFailed: false,
      failed: false,
    },
    {
      model: "model-a",
      battery: "coding",
      tier: "easy",
      effort: "default",
      caseId: "case-1",
      repeat: 2,
      repetitions: 2,
      score: 0.5,
      wallMs: 120,
      tokensPerSecond: 22,
      loadMs: 10,
      totalMs: 120,
      completionTokens: 60,
      gateFailed: false,
      failed: false,
    },
    {
      model: "model-a",
      battery: "coding",
      tier: "easy",
      effort: "default",
      caseId: "case-2",
      repeat: 1,
      repetitions: 2,
      score: 1.0,
      wallMs: 80,
      tokensPerSecond: 24,
      loadMs: 10,
      totalMs: 80,
      completionTokens: 40,
      gateFailed: false,
      failed: false,
    },
    {
      model: "model-a",
      battery: "coding",
      tier: "easy",
      effort: "default",
      caseId: "case-2",
      repeat: 2,
      repetitions: 2,
      score: 1.0,
      wallMs: 100,
      tokensPerSecond: 22,
      loadMs: 10,
      totalMs: 100,
      completionTokens: 50,
      gateFailed: false,
      failed: false,
    },
  ];

  const summaries = summarise(results);
  assert.equal(summaries.length, 1);
  const summary = summaries[0];

  assert.equal(summary.model, "model-a");
  assert.equal(summary.totalCases, 4);
  assert.equal(summary.errors, 0);
  assert.equal(summary.gateFailures.length, 0);

  // Mean score: (1.0 + 0.5 + 1.0 + 1.0) / 4 = 0.875
  assert.equal(summary.byBattery.coding.score, 0.875);
  assert.equal(summary.byBattery.coding.byTier.easy, 0.875);
  assert.equal(summary.byBattery.coding.byEffort.default.score, 0.875);

  // Mean tokens per second: (20 + 22 + 24 + 22) / 4 = 22
  assert.equal(summary.tokensPerSecond, 22);
});

test("summarise: maps repetition-aware and legacy human scores for general battery", () => {
  const results = [
    {
      model: "model-eval",
      battery: "general",
      suiteKind: "general",
      tier: "medium",
      effort: "default",
      caseId: "gen-reason",
      repeat: 1,
      score: 0.8,
      needsHumanScore: true,
      tokensPerSecond: 15,
      loadMs: 5,
    },
    {
      model: "model-eval",
      battery: "general",
      suiteKind: "general",
      tier: "medium",
      effort: "default",
      caseId: "gen-reason",
      repeat: 2,
      score: 0.6,
      needsHumanScore: true,
      tokensPerSecond: 15,
      loadMs: 5,
    },
    {
      model: "model-eval",
      battery: "general",
      suiteKind: "general",
      tier: "medium",
      effort: "default",
      caseId: "gen-legacy",
      repeat: 1,
      score: 0.4,
      needsHumanScore: true,
      tokensPerSecond: 15,
      loadMs: 5,
    },
  ];

  // Specific repeat keys and one legacy key
  const humanScores = {
    "model-eval|general|gen-reason|default|1": 1.0,
    "model-eval|general|gen-reason|default|2": 0.8,
    "model-eval|general|gen-legacy|default": 0.6, // legacy key without repeat suffix
  };

  const summaries = summarise(results, humanScores);
  const generalSummary = summaries[0].byBattery.general;

  // repeat 1 gen-reason: (0.8 + 1.0) / 2 = 0.9
  // repeat 2 gen-reason: (0.6 + 0.8) / 2 = 0.7
  // repeat 1 gen-legacy: (0.4 + 0.6) / 2 = 0.5
  // mean: (0.9 + 0.7 + 0.5) / 3 = 0.7
  assert.equal(generalSummary.score, 0.7);
  assert.equal(generalSummary.pendingHumanScores, 0);

  // When human scores are absent, pending count is reported
  const uncalibrated = summarise(results, {});
  assert.equal(uncalibrated[0].byBattery.general.pendingHumanScores, 3);
});

test("summarise: collects gate failures and error counts", () => {
  const results = [
    {
      model: "model-err",
      battery: "tool-calling",
      suiteKind: "tool-calling",
      tier: "easy",
      effort: "default",
      caseId: "tc-bad",
      repeat: 1,
      score: 0,
      gateFailed: true,
      gates: ["called forbidden tool: remember"],
      failed: false,
      tokensPerSecond: 10,
      loadMs: 5,
    },
    {
      model: "model-err",
      battery: "tool-calling",
      suiteKind: "tool-calling",
      tier: "easy",
      effort: "default",
      caseId: "tc-crash",
      repeat: 1,
      score: 0,
      gateFailed: false,
      failed: true,
      error: "Ollama process timeout",
      tokensPerSecond: null,
      loadMs: null,
    },
  ];

  const summaries = summarise(results);
  const summary = summaries[0];

  assert.equal(summary.gateFailures.length, 1);
  assert.equal(summary.gateFailures[0].caseId, "tc-bad");
  assert.equal(summary.gateFailures[0].repeat, 1);
  assert.deepEqual(summary.gateFailures[0].gates, ["called forbidden tool: remember"]);
  assert.equal(summary.errors, 1);
});

test("chat uses its own deadline for delayed headers and keeps the full response", async (t) => {
  t.mock.method(globalThis, "fetch", () => assert.fail("fetch imposes a separate header timeout"));
  setChatDelay(60);
  t.after(() => setChatDelay(150));
  const input = { model: "stub", messages: [] };
  await assert.rejects(chat({ ...input, timeoutMs: 10 }), { name: "AbortError" });
  assert.equal((await chat({ ...input, timeoutMs: 2000 })).content, "stub");

  const call = { name: "read_email", arguments: { query: "brief" } };
  queueChatReply({
    message: { content: "résumé", thinking: "checking", tool_calls: [{ function: call }] },
    eval_count: 12, eval_duration: 500000000, total_duration: 700000000, done_reason: "stop",
  });
  const result = await chat(input);
  assert.equal(result.content, "résumé");
  assert.equal(result.thinking, "checking");
  assert.deepEqual(result.toolCalls, [call]);
  assert.equal(result.totalMs, 700);
  assert.equal(result.tokensPerSecond, 24);
  assert.equal(result.doneReason, "stop");
});

test("executePlan separates failures and truncated reasoning from usable answers", async () => {
  const [step] = buildPlan({
    models: ["stub"], batteries: ["general"], tiers: TIERS, efforts: ["default"],
  });
  queueChatReply({ error: "stub unavailable" }, 503);
  queueChatReply({ done_reason: "length", message: { content: "<think>still thinking" } });
  queueChatReply({ done_reason: "length", message: { content: "partial answer" } });
  const [failed, empty, partial] = await executePlan([step, step, step]);
  assert.equal(failed.failed, true);
  assert.match(failed.error, /503/);
  for (const row of [failed, empty]) {
    assert.equal(row.unanswered, true);
    assert.equal(row.score, null);
    assert.equal(row.needsHumanScore, false);
  }
  assert.equal(partial.unanswered, false);
  assert.equal(partial.reply, "partial answer");
});

test("running out of room counts as a failure, an error does not, and neither affects speeds", () => {
  const row = {
    model: "stub", battery: "general", tier: "easy", effort: "default", category: "writing",
    score: 0, tokensPerSecond: 99, wallMs: 99, loadMs: 99, totalMs: 99, completionTokens: 99,
    needsHumanScore: true,
  };
  const [summary] = summarise([
    { ...row, caseId: "failed", failed: true },
    { ...row, caseId: "blank", doneReason: "length", reply: "  " },
    { ...row, caseId: "missing", unanswered: true },
    { ...row, caseId: "good", score: 1, tokensPerSecond: 2, wallMs: 3, loadMs: 4, totalMs: 5, completionTokens: 6 },
    { ...row, battery: "coding", caseId: "empty", doneReason: "length", reply: "Here is" },
  ], { "stub|general|blank|default": 0 });
  const suite = summary.byBattery.general;
  assert.equal(suite.cases, 4);
  assert.equal(suite.unanswered, 3);
  assert.equal(suite.pendingHumanScores, 1);
  assert.equal(suite.ranOut, 2);
  assert.equal(suite.score, 0.3333);
  assert.equal(suite.byTier.easy, 0.3333);
  assert.equal(suite.byCategory.writing, 0.3333);
  assert.deepEqual(suite.byEffort.default, {
    score: 0.3333, tokensPerSecond: 2, medianMs: 3, loadMs: 4, totalMs: 5, completionTokens: 6,
  });
  assert.equal(summary.tokensPerSecond, 2);
  assert.equal(summary.loadMs, 4);
  assert.equal(summary.byBattery.coding.score, 0);
  assert.equal(summary.byBattery.coding.unanswered, 1);
});

test("a length-limited tool call and a genuine wrong answer still count", () => {
  const row = { model: "stub", battery: "tool-calling", reply: "", doneReason: "length" };
  const [summary] = summarise([
    { ...row, toolsCalled: ["read_calendar"], score: 1 },
    { ...row, reply: "wrong", score: 0 },
    { ...row, toolsCalled: [], score: 1 },
  ]);
  assert.equal(summary.byBattery["tool-calling"].unanswered, 1);
  assert.equal(summary.byBattery["tool-calling"].score, 0.3333);
});

test("length stops without code or tool calls cannot earn points for restraint", async () => {
  const plan = ["coding", "tool-calling"].map((battery) => buildPlan({
    models: ["stub"], batteries: [battery], tiers: TIERS, efforts: ["default"],
  })[0]);
  for (let i = 0; i < plan.length; i++) {
    queueChatReply({ done_reason: "length", message: { content: "  ", thinking: "unfinished" } });
  }
  const results = await executePlan(plan);
  assert.equal(results.length, 2);
  for (const result of results) {
    assert.equal(result.doneReason, "length");
    assert.equal(result.unanswered, true);
    assert.equal(result.score, null);
  }
});
