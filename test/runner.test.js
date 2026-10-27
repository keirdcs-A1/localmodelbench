import "./helpers/isolate.js";
import test from "node:test";
import assert from "node:assert/strict";

import { buildPlan, summarise, SUITES, TIERS, EFFORTS } from "../lib/runner.js";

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
