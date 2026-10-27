import "./helpers/isolate.js";
import test from "node:test";
import assert from "node:assert/strict";
import { unlink, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  reconcileRun,
  reconcileStaleRuns,
  saveRun,
  loadRun,
  listRuns,
  saveHumanScore,
  loadHumanScores,
  RESULTS_DIR,
} from "../lib/store.js";

test("reconcileRun: transitions running run to interrupted and populates error, finishedAt, done", () => {
  const run = { id: "test-run-1", status: "running" };
  const modified = reconcileRun(run);
  assert.equal(modified, true);
  assert.equal(run.status, "interrupted");
  assert.ok(typeof run.finishedAt === "string" && run.finishedAt.length > 0);
  assert.equal(run.done, 0);
  assert.equal(run.error, "Server process terminated before run completed");

  // Uses results length for done count when results array is present
  const runWithResults = {
    id: "test-run-2",
    status: "running",
    results: [{ score: 1 }, { score: 0 }, { score: 0.5 }],
  };
  assert.equal(reconcileRun(runWithResults), true);
  assert.equal(runWithResults.done, 3);

  // Preserves pre-existing finishedAt, done, and error
  const runPreserved = {
    id: "test-run-3",
    status: "running",
    finishedAt: "2026-01-01T00:00:00.000Z",
    done: 7,
    error: "Custom crash reason",
  };
  assert.equal(reconcileRun(runPreserved), true);
  assert.equal(runPreserved.finishedAt, "2026-01-01T00:00:00.000Z");
  assert.equal(runPreserved.done, 7);
  assert.equal(runPreserved.error, "Custom crash reason");
});

test("reconcileRun: leaves non-running runs untouched", () => {
  assert.equal(reconcileRun(null), false);
  assert.equal(reconcileRun(undefined), false);

  const finishedRun = { id: "f1", status: "finished", finishedAt: "2026-01-01T00:00:00.000Z" };
  assert.equal(reconcileRun(finishedRun), false);
  assert.equal(finishedRun.status, "finished");
  assert.equal(finishedRun.finishedAt, "2026-01-01T00:00:00.000Z");

  const failedRun = { id: "f2", status: "failed", error: "Initial failure" };
  assert.equal(reconcileRun(failedRun), false);
  assert.equal(failedRun.status, "failed");

  const cancelledRun = { id: "c1", status: "cancelled" };
  assert.equal(reconcileRun(cancelledRun), false);
  assert.equal(cancelledRun.status, "cancelled");
});

test("reconcileStaleRuns: reconciles stale runs on disk and excludes activeRunId", async () => {
  const staleId = `test-stale-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const activeId = `test-active-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const finishedId = `test-finished-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  const stalePath = path.join(RESULTS_DIR, `${staleId}.json`);
  const activePath = path.join(RESULTS_DIR, `${activeId}.json`);
  const finishedPath = path.join(RESULTS_DIR, `${finishedId}.json`);

  try {
    await saveRun({
      id: staleId,
      status: "running",
      startedAt: "2026-10-14T20:00:00.000Z",
      results: [{ score: 1 }, { score: 1 }],
    });
    await saveRun({
      id: activeId,
      status: "running",
      startedAt: "2026-10-14T21:00:00.000Z",
      results: [],
    });
    await saveRun({
      id: finishedId,
      status: "finished",
      startedAt: "2026-10-14T19:00:00.000Z",
      finishedAt: "2026-10-14T19:30:00.000Z",
      results: [],
    });

    const reconciled = await reconcileStaleRuns({ activeRunId: activeId });
    assert.ok(reconciled.includes(staleId), "Stale run should be reconciled");
    assert.ok(!reconciled.includes(activeId), "Active run must be excluded from reconciliation");
    assert.ok(!reconciled.includes(finishedId), "Finished run must not be reconciled");

    const staleDisk = JSON.parse(await readFile(stalePath, "utf8"));
    assert.equal(staleDisk.status, "interrupted");
    assert.equal(staleDisk.done, 2);
    assert.ok(staleDisk.finishedAt);
    assert.equal(staleDisk.error, "Server process terminated before run completed");

    const activeDisk = JSON.parse(await readFile(activePath, "utf8"));
    assert.equal(activeDisk.status, "running");
    assert.equal(activeDisk.finishedAt, undefined);

    const finishedDisk = JSON.parse(await readFile(finishedPath, "utf8"));
    assert.equal(finishedDisk.status, "finished");

    // Idempotent: second call should not reconcile staleId again
    const secondPass = await reconcileStaleRuns({ activeRunId: activeId });
    assert.ok(!secondPass.includes(staleId));
  } finally {
    await unlink(stalePath).catch(() => {});
    await unlink(activePath).catch(() => {});
    await unlink(finishedPath).catch(() => {});
  }
});

test("listRuns: returns runs sorted by startedAt descending and reconciles stale runs", async () => {
  const olderId = `test-list-old-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const newerId = `test-list-new-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  const olderPath = path.join(RESULTS_DIR, `${olderId}.json`);
  const newerPath = path.join(RESULTS_DIR, `${newerId}.json`);

  try {
    await saveRun({
      id: olderId,
      startedAt: "2026-01-01T10:00:00.000Z",
      status: "finished",
      config: { models: ["model-old"], batteries: ["coding"] },
      results: [{ score: 1 }],
    });
    await saveRun({
      id: newerId,
      startedAt: "2026-02-01T10:00:00.000Z",
      status: "running",
      config: { models: ["model-new"], batteries: ["general"] },
      results: [],
    });

    // When activeRunId is specified, newerId is kept as running
    const runsWithActive = await listRuns({ activeRunId: newerId });
    const newerEntry = runsWithActive.find((r) => r.id === newerId);
    const olderEntry = runsWithActive.find((r) => r.id === olderId);
    assert.ok(newerEntry);
    assert.ok(olderEntry);
    assert.equal(newerEntry.status, "running");
    assert.equal(olderEntry.status, "finished");

    const newerIdx = runsWithActive.findIndex((r) => r.id === newerId);
    const olderIdx = runsWithActive.findIndex((r) => r.id === olderId);
    assert.ok(newerIdx < olderIdx, "Runs must be sorted descending by startedAt");

    // When listed without activeRunId, newerId is reconciled to interrupted
    const runsReconciled = await listRuns();
    const newerAfter = runsReconciled.find((r) => r.id === newerId);
    assert.equal(newerAfter.status, "interrupted");
    assert.ok(newerAfter.finishedAt);
  } finally {
    await unlink(olderPath).catch(() => {});
    await unlink(newerPath).catch(() => {});
  }
});

test("loadRun: returns parsed run, reconciles stale run, and returns null for missing ID", async () => {
  const missing = await loadRun("non-existent-run-id-999999");
  assert.equal(missing, null);

  const testId = `test-load-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const testPath = path.join(RESULTS_DIR, `${testId}.json`);

  try {
    await saveRun({
      id: testId,
      status: "running",
      startedAt: "2026-10-14T12:00:00.000Z",
      results: [{ score: 0.8 }],
    });

    // Excluded by activeRunId
    const active = await loadRun(testId, { activeRunId: testId });
    assert.ok(active);
    assert.equal(active.status, "running");

    // Reconciled when not active
    const stale = await loadRun(testId);
    assert.ok(stale);
    assert.equal(stale.status, "interrupted");
    assert.equal(stale.done, 1);
    assert.ok(stale.finishedAt);
    assert.equal(stale.error, "Server process terminated before run completed");

    // Verified saved on disk
    const disk = JSON.parse(await readFile(testPath, "utf8"));
    assert.equal(disk.status, "interrupted");
  } finally {
    await unlink(testPath).catch(() => {});
  }
});

test("reconcileStaleRuns and loadRun: gracefully skip unreadable or corrupt JSON files", async () => {
  const corruptId = `test-corrupt-${Date.now()}`;
  const corruptPath = path.join(RESULTS_DIR, `${corruptId}.json`);

  try {
    await writeFile(corruptPath, "not valid json {", "utf8");

    // loadRun returns null for unparseable file
    const loaded = await loadRun(corruptId);
    assert.equal(loaded, null);

    // reconcileStaleRuns does not crash and skips corrupt file
    const reconciled = await reconcileStaleRuns();
    assert.ok(!reconciled.includes(corruptId));
  } finally {
    await unlink(corruptPath).catch(() => {});
  }
});

test("saveHumanScore and loadHumanScores: persists scores, updates repetition keys, deletes score when value is null", async () => {
  const initial = await loadHumanScores();
  const testKey = `test-model|tool-calling|tc-test-case|default|2`;
  const otherKey = `test-model|tool-calling|tc-test-case|default|1`;

  try {
    // Save new score
    await saveHumanScore(testKey, 0.75);
    const loaded1 = await loadHumanScores();
    assert.equal(loaded1[testKey], 0.75);

    // Save repetition-specific score
    await saveHumanScore(otherKey, 0.5);
    const loaded2 = await loadHumanScores();
    assert.equal(loaded2[otherKey], 0.5);
    assert.equal(loaded2[testKey], 0.75);

    // Update existing score
    await saveHumanScore(testKey, 1.0);
    const loaded3 = await loadHumanScores();
    assert.equal(loaded3[testKey], 1.0);

    // Delete score with null
    await saveHumanScore(testKey, null);
    const loaded4 = await loadHumanScores();
    assert.equal(testKey in loaded4, false);
    assert.equal(loaded4[otherKey], 0.5);

    // Clean up other key
    await saveHumanScore(otherKey, null);
    const loadedFinal = await loadHumanScores();
    assert.equal(otherKey in loadedFinal, false);
  } finally {
    // Ensure test keys are removed even on failure
    await saveHumanScore(testKey, null).catch(() => {});
    await saveHumanScore(otherKey, null).catch(() => {});
  }
});

test("loadHumanScores: returns empty object when scores file does not exist", async () => {
  const scoresPath = path.join(RESULTS_DIR, "human-scores.json");
  let existingContent = null;
  try {
    existingContent = await readFile(scoresPath, "utf8");
    await unlink(scoresPath);
  } catch {
    // file might not exist
  }

  try {
    const scores = await loadHumanScores();
    assert.deepEqual(scores, {});
  } finally {
    if (existingContent !== null) {
      await writeFile(scoresPath, existingContent, "utf8");
    }
  }
});
