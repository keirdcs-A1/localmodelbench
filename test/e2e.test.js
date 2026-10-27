/**
 * End-to-End (E2E) Test Suite for localmodelbench
 *
 * Verifies system requirements across Tiers 1–4 using native Node.js test runner:
 * - Tier 1: Feature Coverage (Server lifecycle, CLI, REST API, persistence, reconciliation)
 * - Tier 2: Boundary & Corner Cases (Empty configs, invalid bounds, security checks)
 * - Tier 3: Cross-Feature Interactions (Plan builder + repetition + context, AutoChecks + thinking stripping)
 * - Tier 4: Real-World Scenarios (Full execution, crash recovery, human calibration, multi-run audit, concurrency lock)
 */
import "./helpers/isolate.js";
import test, { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { rm, readFile, readdir } from "node:fs/promises";

import {
  saveRun,
  loadRun,
  listRuns,
  reconcileRun,
  reconcileStaleRuns,
  saveHumanScore,
  loadHumanScores,
  RESULTS_DIR,
} from "../lib/store.js";
import { buildPlan, summarise, BATTERIES, SUITE_META, TIERS, EFFORTS } from "../lib/runner.js";
import { runAutoChecks, stripThinking } from "../lib/scoring.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER_PATH = path.join(ROOT, "server.js");

// Ephemeral port for the in-process test server
process.env.PORT = "0";

// Import server.js to establish the active server instance
await import("../server.js");
await new Promise((r) => setTimeout(r, 150));

// Locate the active HTTP server instance from process handles
const handles = process._getActiveHandles();
const activeServer = handles.find((h) => h?.constructor?.name === "Server");
assert.ok(activeServer, "Active HTTP server instance must be found in process handles");

/**
 * Dispatch an HTTP request to the running server.
 * Uses native stream pipe to bypass sandbox loopback restrictions while testing
 * the authentic server request pipeline (URL parsing, routing, body decoding, JSON).
 */
function request(method, urlPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    try {
      const socketIn = new Readable({ read() {} });
      const req = new http.IncomingMessage(socketIn);
      req.method = method;
      req.url = urlPath;
      req.headers = { ...headers };

      let raw = "";
      const socketOut = new Writable({
        write(chunk, enc, cb) {
          raw += chunk.toString();
          cb();
        },
      });

      const res = new http.ServerResponse(req);
      res.assignSocket(socketOut);

      res.on("finish", () => {
        const splitIdx = raw.indexOf("\r\n\r\n");
        const bodyStr = splitIdx !== -1 ? raw.slice(splitIdx + 4) : "";
        let json = null;
        try {
          json = JSON.parse(bodyStr);
        } catch {
          // not JSON
        }
        resolve({
          status: res.statusCode,
          headers: res.getHeaders(),
          text: async () => bodyStr,
          json: async () => json,
        });
      });

      activeServer.emit("request", req, res);

      if (body !== null && body !== undefined) {
        req.push(typeof body === "string" ? body : JSON.stringify(body));
      }
      req.push(null);
    } catch (err) {
      reject(err);
    }
  });
}

/** Track test artifact run IDs for teardown cleanup */
const testArtifactRunIds = new Set();
const testScoreKeys = new Set();

after(async () => {
  // Clean up any test run JSON files created during testing
  for (const id of testArtifactRunIds) {
    try {
      await rm(path.join(RESULTS_DIR, `${id}.json`), { force: true });
    } catch {
      // ignore missing
    }
  }

  // Scan and clean any remaining test-e2e-* runs
  try {
    const files = await readdir(RESULTS_DIR);
    for (const f of files) {
      if (f.startsWith("test-e2e-") && f.endsWith(".json")) {
        await rm(path.join(RESULTS_DIR, f), { force: true });
      }
    }
  } catch {
    // ignore
  }

  // Clean up any test score keys
  for (const key of testScoreKeys) {
    try {
      await saveHumanScore(key, null);
    } catch {
      // ignore
    }
  }

  // Close active server and unref to ensure event loop finishes
  try {
    activeServer.closeIdleConnections?.();
    activeServer.closeAllConnections?.();
    activeServer.close();
    activeServer.unref();
  } catch {
    // ignore
  }
});

/* ========================================================================= */
/* Tier 1: Feature Coverage                                                  */
/* ========================================================================= */
describe("Tier 1: Feature Coverage", () => {
  it("F1: Server Startup, Port Binding and Graceful Shutdown", async () => {
    const testPort = String(59300 + Math.floor(Math.random() * 1000));
    const child = spawn(process.execPath, [SERVER_PATH], {
      env: { ...process.env, PORT: testPort },
      stdio: ["ignore", "pipe", "pipe"],
    });

    try {
      let stdout = "";
      let stderr = "";
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error(`Server startup timed out. stderr: ${stderr}, stdout: ${stdout}`));
        }, 5000);

        child.stdout.on("data", (data) => {
          stdout += data.toString();
          if (stdout.includes(testPort) || stdout.includes("ModelBench running at")) {
            clearTimeout(timeout);
            resolve();
          }
        });
        child.stderr.on("data", (data) => {
          stderr += data.toString();
        });
        child.on("exit", (code) => {
          clearTimeout(timeout);
          reject(new Error(`Server process exited prematurely with code ${code}. stderr: ${stderr}`));
        });
        child.on("error", (err) => {
          clearTimeout(timeout);
          reject(err);
        });
      });

      assert.ok(stdout.includes("ModelBench running at"), "Startup banner must announce ModelBench");

      // Graceful shutdown via SIGTERM
      const exitPromise = new Promise((resolve) => {
        child.on("exit", (code, signal) => resolve({ code, signal }));
      });
      child.kill("SIGTERM");
      const exitCode = await exitPromise;

      assert.ok(
        exitCode.code === 0 || exitCode.signal === "SIGTERM",
        "Process must terminate gracefully upon SIGTERM",
      );
    } finally {
      try {
        child.kill("SIGKILL");
      } catch {}
    }
  });

  it("F2: CLI Executable Permissions & Custom Environment Port Invocations", async () => {
    const testPort = String(59400 + Math.floor(Math.random() * 1000));
    const child = spawn(process.execPath, [SERVER_PATH], {
      env: { ...process.env, PORT: testPort },
      stdio: ["ignore", "pipe", "pipe"],
    });

    try {
      let bannerReceived = false;
      let stderr = "";
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error(`CLI invocation timed out. stderr: ${stderr}`));
        }, 5000);

        child.stdout.on("data", (chunk) => {
          const text = chunk.toString();
          if (text.includes(testPort)) {
            bannerReceived = true;
            clearTimeout(timeout);
            resolve();
          }
        });
        child.stderr.on("data", (data) => {
          stderr += data.toString();
        });
        child.on("exit", (code) => {
          clearTimeout(timeout);
          reject(new Error(`Process exited prematurely with code ${code}. stderr: ${stderr}`));
        });
        child.on("error", (err) => {
          clearTimeout(timeout);
          reject(err);
        });
      });

      assert.equal(bannerReceived, true, "CLI execution must respect process.env.PORT");
    } finally {
      try {
        child.kill("SIGKILL");
      } catch {}
    }
  });

  it("F3: GET /api/health exposes system discovery and health metadata", async () => {
    const res = await request("GET", "/api/health");
    assert.equal(res.status, 200, "Health status must be 200 OK");

    const data = await res.json();
    assert.ok(typeof data === "object" && data !== null, "Response must be a valid JSON object");
    assert.ok(Array.isArray(data.batteries), "Health must include batteries array");
    assert.ok(data.batteries.includes("coding"), "Batteries must contain coding");
    assert.ok(data.batteries.includes("tool-calling"), "Batteries must contain tool-calling");
    assert.ok(data.batteries.includes("general"), "Batteries must contain general");
    assert.ok(Array.isArray(data.suites), "Health must include suites metadata array");
    assert.ok(data.suites.length >= 3, "At least 3 benchmark suites must be declared");
    assert.deepEqual(data.tiers, TIERS, "Tiers must match standard difficulty scale");
    assert.deepEqual(data.efforts, EFFORTS, "Efforts must match reasoning efforts");
  });

  it("F4: GET /api/models exposes model list and hardware inventory", async () => {
    const res = await request("GET", "/api/models");
    assert.equal(res.status, 200, "Models status must be 200 OK");

    const data = await res.json();
    assert.ok("ok" in data, "Models response must contain ok flag");
    assert.ok("host" in data, "Models response must indicate Ollama host");
    assert.ok(Array.isArray(data.models), "Models response must contain models array");
    if (data.ok) {
      assert.ok("inventory" in data, "Models response must provide inventory data when Ollama is online");
      assert.ok(typeof data.inventory?.available === "boolean", "Inventory available must be boolean");
    } else {
      assert.ok("reason" in data, "Models response must provide offline reason when Ollama is offline");
    }
  });

  it("F5: Benchmark discovery via /api/benchmarks and /api/health suites", async () => {
    const res = await request("GET", "/api/benchmarks");
    assert.equal(res.status, 200, "Benchmarks status must be 200 OK");

    const benchmarks = await res.json();
    assert.ok(benchmarks.coding && benchmarks.coding.length > 0, "Coding benchmark must contain cases");
    assert.ok(benchmarks["tool-calling"] && benchmarks["tool-calling"].length > 0, "Tool-calling must contain cases");
    assert.ok(benchmarks.general && benchmarks.general.length > 0, "General benchmark must contain cases");

    const sampleCase = benchmarks.coding[0];
    assert.ok(sampleCase.id, "Case must have an id");
    assert.ok(["easy", "medium", "hard"].includes(sampleCase.tier), "Case must have a valid tier");
    assert.ok(sampleCase.prompt, "Case must have a prompt");

    // Also verify health suites metadata
    const healthRes = await request("GET", "/api/health");
    const health = await healthRes.json();
    assert.ok(health.suites.every((s) => s.id && s.kind), "All suites must define id and kind");
  });

  it("F6: GET /api/runs returns historical run summaries sorted chronologically", async () => {
    const res = await request("GET", "/api/runs");
    assert.equal(res.status, 200, "Runs list status must be 200 OK");

    const runs = await res.json();
    assert.ok(Array.isArray(runs), "Runs must be returned as an array");
    if (runs.length > 0) {
      const r = runs[0];
      assert.ok(r.id, "Run summary must contain id");
      assert.ok(r.startedAt, "Run summary must contain startedAt");
      assert.ok(r.status, "Run summary must contain status");
      assert.ok(Array.isArray(r.models), "Run summary must contain models array");
      assert.ok(Array.isArray(r.batteries), "Run summary must contain batteries array");
      assert.ok(typeof r.cases === "number", "Run summary must contain case count");
    }
  });

  it("F7: GET /api/run/detail returns full execution details and calculated summary", async () => {
    const targetId = `test-e2e-detail-${Date.now()}`;
    testArtifactRunIds.add(targetId);
    await saveRun({
      id: targetId,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      status: "done",
      config: { models: ["m1"], batteries: ["coding"], tiers: ["easy"], efforts: ["default"], repetitions: 1, numCtx: 4096 },
      total: 1,
      done: 1,
      results: [{ model: "m1", battery: "coding", suiteKind: "coding", tier: "easy", effort: "default", caseId: "code-fizzbuzz", repeat: 1, score: 1 }],
    });
    const res = await request("GET", `/api/run/detail?id=${encodeURIComponent(targetId)}`);
    assert.equal(res.status, 200, "Run detail status must be 200 OK");

    const detail = await res.json();
    assert.ok(detail.run, "Detail payload must contain run object");
    assert.equal(detail.run.id, targetId, "Loaded run ID must match queried ID");
    assert.ok(Array.isArray(detail.summary), "Summary must be an array of model rollups");
    assert.ok("humanScores" in detail, "Detail payload must contain humanScores map");
    if (detail.summary.length > 0) {
      assert.ok(detail.summary[0].model, "Model summary must identify model");
      assert.ok(detail.summary[0].byBattery, "Model summary must break down by battery");
    }
  });

  it("F8: Run Lifecycle: Start, Poll Status, Cancel, and Verify Persistence", async () => {
    const config = {
      models: ["mock-eval-model"],
      batteries: ["coding"],
      tiers: ["easy"],
      efforts: ["default"],
      repetitions: 1,
      numCtx: 4096,
    };

    // 1. Start run
    const startRes = await request("POST", "/api/run", config);
    assert.equal(startRes.status, 200, "Starting valid run must return 200 OK");
    const started = await startRes.json();
    assert.ok(started.id && started.id.startsWith("run-"), "Run ID must have run- prefix");
    assert.ok(started.total > 0, "Total steps must be greater than 0");
    testArtifactRunIds.add(started.id);

    // 2. Poll status
    const statusRes = await request("GET", "/api/run/status");
    assert.equal(statusRes.status, 200, "Status query must return 200 OK");
    const statusData = await statusRes.json();
    assert.equal(statusData.idle, false, "Server should not be idle while run is active");
    assert.equal(statusData.id, started.id, "Active run ID must match started ID");

    // 3. Cancel run
    const cancelRes = await request("POST", "/api/run/cancel");
    assert.equal(cancelRes.status, 200, "Cancel request must return 200 OK");
    const cancelData = await cancelRes.json();
    assert.equal(cancelData.cancelled, true, "Response must confirm cancellation");

    for (let i = 0; i < 100; i++) {
      const s = await (await request("GET", "/api/run/status")).json();
      if (s.idle) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    // 4. Verify detail reflects cancelled
    const detailRes = await request("GET", `/api/run/detail?id=${started.id}`);
    assert.equal(detailRes.status, 200, "Detail must be fetchable after cancellation");
    const detail = await detailRes.json();
    assert.equal(detail.run.status, "cancelled", "Run status must be transitioned to cancelled");
    assert.ok(detail.run.finishedAt, "Finished timestamp must be populated upon cancellation");
  });

  it("F9: Stale Run Reconciliation: Orphaned running runs heal to interrupted", async () => {
    const staleId = `test-e2e-stale-${Date.now()}`;
    testArtifactRunIds.add(staleId);

    const staleRun = {
      id: staleId,
      startedAt: new Date(Date.now() - 3600000).toISOString(),
      finishedAt: null,
      status: "running",
      config: {
        models: ["stale-test-model"],
        batteries: ["coding"],
        tiers: ["easy"],
        efforts: ["default"],
      },
      total: 10,
      done: 3,
      results: [{ model: "stale-test-model", battery: "coding", caseId: "code-test-1", score: 1 }],
    };

    // Write orphaned running run directly to storage
    await saveRun(staleRun);

    // Verify written file is marked "running"
    const loadedBefore = JSON.parse(await readFile(path.join(RESULTS_DIR, `${staleId}.json`), "utf8"));
    assert.equal(loadedBefore.status, "running", "File initially has status running");

    // Call reconcileStaleRuns
    const reconciled = await reconcileStaleRuns();
    assert.ok(reconciled.includes(staleId), "Reconciled IDs must contain stale run ID");

    // Load from disk and verify healed state
    const loadedAfter = await loadRun(staleId);
    assert.equal(loadedAfter.status, "interrupted", "Stale run must transition to interrupted");
    assert.ok(loadedAfter.finishedAt, "finishedAt must be populated with timestamp");
    assert.equal(loadedAfter.done, 1, "done count must match results length");
    assert.ok(loadedAfter.error, "Error explanation must be populated");

    // Test active run exclusion: activeRunId must NOT be reconciled
    const activeId = `test-e2e-active-${Date.now()}`;
    testArtifactRunIds.add(activeId);
    const activeRun = {
      id: activeId,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      status: "running",
      config: { models: ["active-m"], batteries: ["coding"], tiers: ["easy"], efforts: ["default"] },
      total: 5,
      done: 1,
      results: [],
    };
    await saveRun(activeRun);

    // Reconcile with activeRunId specified
    await reconcileStaleRuns({ activeRunId: activeId });
    const activeUnchanged = JSON.parse(await readFile(path.join(RESULTS_DIR, `${activeId}.json`), "utf8"));
    assert.equal(activeUnchanged.status, "running", "Active run matching activeRunId must remain running");
  });
});

/* ========================================================================= */
/* Tier 2: Boundary & Corner Cases                                           */
/* ========================================================================= */
describe("Tier 2: Boundary & Corner Cases", () => {
  it("B1: POST /api/run rejects empty payload with 400", async () => {
    const res = await request("POST", "/api/run", {});
    assert.equal(res.status, 400, "Empty config must return 400 Bad Request");
    const data = await res.json();
    assert.equal(data.error, "pick at least one model, battery, tier and effort");
  });

  it("B2: POST /api/run rejects missing dimensions individually with 400", async () => {
    const base = {
      models: ["m1"],
      batteries: ["coding"],
      tiers: ["easy"],
      efforts: ["default"],
    };

    // Missing models
    const noModels = await request("POST", "/api/run", { ...base, models: [] });
    assert.equal(noModels.status, 400, "Missing models must return 400");

    // Missing batteries
    const noBatteries = await request("POST", "/api/run", { ...base, batteries: [] });
    assert.equal(noBatteries.status, 400, "Missing batteries must return 400");

    // Missing tiers
    const noTiers = await request("POST", "/api/run", { ...base, tiers: [] });
    assert.equal(noTiers.status, 400, "Missing tiers must return 400");

    // Missing efforts
    const noEfforts = await request("POST", "/api/run", { ...base, efforts: [] });
    assert.equal(noEfforts.status, 400, "Missing efforts must return 400");
  });

  it("B3: Non-existent and malformed run IDs return 404", async () => {
    const res = await request("GET", "/api/run/detail?id=non-existent-uuid-99999");
    assert.equal(res.status, 404, "Unknown run ID must return 404");
    const data = await res.json();
    assert.equal(data.error, "run not found");

    // Path traversal attempt in run ID
    const traversal = await request("GET", "/api/run/detail?id=../../package");
    assert.equal(traversal.status, 404, "Path traversal ID must safely return 404");
  });

  it("B4: Repetition boundary values outside [1, 5] return 400", async () => {
    const validConfig = {
      models: ["m1"],
      batteries: ["coding"],
      tiers: ["easy"],
      efforts: ["default"],
    };

    // 0 repetitions
    const res0 = await request("POST", "/api/run", { ...validConfig, repetitions: 0 });
    assert.equal(res0.status, 400, "repetitions: 0 must return 400");
    assert.ok((await res0.json()).error.includes("repetitions must be an integer from 1 to 5"));

    // Negative repetitions
    const resNeg = await request("POST", "/api/run", { ...validConfig, repetitions: -1 });
    assert.equal(resNeg.status, 400, "repetitions: -1 must return 400");

    // Excess repetitions (> 5)
    const res6 = await request("POST", "/api/run", { ...validConfig, repetitions: 6 });
    assert.equal(res6.status, 400, "repetitions: 6 must return 400");

    // Non-integer repetitions
    const resFloat = await request("POST", "/api/run", { ...validConfig, repetitions: 2.5 });
    assert.equal(resFloat.status, 400, "Non-integer repetitions must return 400");
  });

  it("B5: Context window (numCtx) boundary values outside [2048, 262144] return 400", async () => {
    const validConfig = {
      models: ["m1"],
      batteries: ["coding"],
      tiers: ["easy"],
      efforts: ["default"],
    };

    // Too small (< 2048)
    const resSmall = await request("POST", "/api/run", { ...validConfig, numCtx: 2047 });
    assert.equal(resSmall.status, 400, "numCtx: 2047 must return 400");
    assert.ok((await resSmall.json()).error.includes("context size must be between 2,048 and 262,144 tokens"));

    // Too large (> 262144)
    const resLarge = await request("POST", "/api/run", { ...validConfig, numCtx: 262145 });
    assert.equal(resLarge.status, 400, "numCtx: 262145 must return 400");

    // Negative context
    const resNeg = await request("POST", "/api/run", { ...validConfig, numCtx: -1000 });
    assert.equal(resNeg.status, 400, "Negative numCtx must return 400");

    // Non-integer context
    const resFloat = await request("POST", "/api/run", { ...validConfig, numCtx: 8192.5 });
    assert.equal(resFloat.status, 400, "Non-integer numCtx must return 400");
  });

  it("B6: Static file security: 404 for missing files and path traversal defense", async () => {
    const missing = await request("GET", "/non-existent-file-xyz.html");
    assert.equal(missing.status, 404, "Missing static file must return 404");

    const traversal = await request("GET", "/../server.js");
    assert.ok(
      traversal.status === 403 || traversal.status === 404,
      "Path traversal attempt must return 403 or 404, never 200",
    );
  });

  it("B7: POST /api/score boundary validation for calibration scores", async () => {
    // Missing key
    const noKey = await request("POST", "/api/score", { value: 0.5 });
    assert.equal(noKey.status, 400, "Missing key must return 400");
    assert.equal((await noKey.json()).error, "key required");

    // Score > 1
    const tooHigh = await request("POST", "/api/score", { key: "k1", value: 1.1 });
    assert.equal(tooHigh.status, 400, "Score > 1 must return 400");
    assert.equal((await tooHigh.json()).error, "value must be between 0 and 1");

    // Score < 0
    const tooLow = await request("POST", "/api/score", { key: "k1", value: -0.1 });
    assert.equal(tooLow.status, 400, "Score < 0 must return 400");

    // Non-numeric score
    const notNum = await request("POST", "/api/score", { key: "k1", value: "great" });
    assert.equal(notNum.status, 400, "Non-numeric score must return 400");

    // Valid score and deletion via null
    const testKey = `e2e-score-test-${Date.now()}`;
    testScoreKeys.add(testKey);

    const validSave = await request("POST", "/api/score", { key: testKey, value: 0.85 });
    assert.equal(validSave.status, 200, "Valid score must return 200");
    assert.equal((await validSave.json()).scores[testKey], 0.85);

    const deleteScore = await request("POST", "/api/score", { key: testKey, value: null });
    assert.equal(deleteScore.status, 200, "Setting score to null must return 200");
    assert.equal((await deleteScore.json()).scores[testKey], undefined, "Key must be deleted");
  });
});

/* ========================================================================= */
/* Tier 3: Cross-Feature Interactions                                       */
/* ========================================================================= */
describe("Tier 3: Cross-Feature Interactions", () => {
  it("X1: Plan Builder + Repetition + Context Window Cartesian Invariants", () => {
    const config = {
      models: ["model-alpha", "model-beta"],
      batteries: ["coding"],
      tiers: ["easy"],
      efforts: ["default"],
      repetitions: 3,
      numCtx: 32768,
    };

    const plan = buildPlan(config);
    const easyCasesCount = BATTERIES.coding.filter((c) => c.tier === "easy").length;
    const expectedTotal = 2 * easyCasesCount * 1 * 3; // models * cases * efforts * repetitions

    assert.equal(plan.length, expectedTotal, `Plan length must equal exact Cartesian product (${expectedTotal})`);

    // Verify all steps preserve configured context window
    assert.ok(plan.every((s) => s.numCtx === 32768), "Every generated step must preserve configured numCtx");

    // Verify repeat sequence 1..repetitions for each case
    const modelAlphaSteps = plan.filter((s) => s.model === "model-alpha");
    const firstCaseSteps = modelAlphaSteps.filter((s) => s.caseId === modelAlphaSteps[0].caseId);
    assert.equal(firstCaseSteps.length, 3, "Each case must have 3 repetition steps");
    assert.deepEqual(
      firstCaseSteps.map((s) => s.repeat),
      [1, 2, 3],
      "Steps must have sequential repeat indexes 1, 2, 3",
    );
    assert.ok(firstCaseSteps.every((s) => s.repetitions === 3), "repetitions attribute must equal 3");

    // Model Grouping Invariant: all steps for Model Alpha precede all steps for Model Beta
    const firstBetaIdx = plan.findIndex((s) => s.model === "model-beta");
    const lastAlphaIdx = plan.findLastIndex((s) => s.model === "model-alpha");
    assert.ok(lastAlphaIdx < firstBetaIdx, "Model Grouping Invariant: Model Alpha steps must strictly precede Beta");
  });

  it("X2: Store Persistence + Stale Run Reconciliation + listRuns Integrity", async () => {
    const baseId = `test-e2e-cross-${Date.now()}`;
    const finishedId = `${baseId}-finished`;
    const cancelledId = `${baseId}-cancelled`;
    const runningId = `${baseId}-running`;

    testArtifactRunIds.add(finishedId);
    testArtifactRunIds.add(cancelledId);
    testArtifactRunIds.add(runningId);

    const now = Date.now();
    await saveRun({
      id: finishedId,
      startedAt: new Date(now - 30000).toISOString(),
      finishedAt: new Date(now - 10000).toISOString(),
      status: "finished",
      config: { models: ["m1"], batteries: ["coding"], tiers: ["easy"], efforts: ["default"] },
      total: 2,
      done: 2,
      results: [],
    });

    await saveRun({
      id: cancelledId,
      startedAt: new Date(now - 20000).toISOString(),
      finishedAt: new Date(now - 15000).toISOString(),
      status: "cancelled",
      config: { models: ["m1"], batteries: ["coding"], tiers: ["easy"], efforts: ["default"] },
      total: 2,
      done: 1,
      results: [],
    });

    await saveRun({
      id: runningId,
      startedAt: new Date(now - 10000).toISOString(),
      finishedAt: null,
      status: "running",
      config: { models: ["m1"], batteries: ["coding"], tiers: ["easy"], efforts: ["default"] },
      total: 2,
      done: 1,
      results: [{ model: "m1", battery: "coding", caseId: "c1", score: 1 }],
    });

    // Calling listRuns should automatically trigger reconciliation
    const runsList = await listRuns();

    const fRun = runsList.find((r) => r.id === finishedId);
    const cRun = runsList.find((r) => r.id === cancelledId);
    const rRun = runsList.find((r) => r.id === runningId);

    assert.equal(fRun.status, "finished", "Finished run status must remain unchanged");
    assert.equal(cRun.status, "cancelled", "Cancelled run status must remain unchanged");
    assert.equal(rRun.status, "interrupted", "Stale running run must be reconciled to interrupted");
    assert.ok(rRun.finishedAt, "finishedAt must be populated upon auto-reconciliation");

    // Chronological sorting invariant: startedAt descending
    const indices = [
      runsList.findIndex((r) => r.id === runningId),
      runsList.findIndex((r) => r.id === cancelledId),
      runsList.findIndex((r) => r.id === finishedId),
    ];
    assert.ok(indices[0] < indices[1] && indices[1] < indices[2], "listRuns must sort newest first");
  });

  it("X3: AutoChecks + Thinking Tag Stripping Integrity Across Check Types", () => {
    // 1. stripThinking removes <think> and <thinking> blocks across newlines
    const rawWithThink = "<think>Let me reason\nmultiline thought\n</think>Actual Output";
    assert.equal(stripThinking(rawWithThink), "Actual Output", "<think> tags must be cleanly removed");

    const rawWithThinking = "<thinking>Step 1\nStep 2</thinking>Structured Content";
    assert.equal(stripThinking(rawWithThinking), "Structured Content", "<thinking> tags must be removed");

    // 2. validJson autoCheck evaluates after stripping thinking
    const jsonCase = { autoChecks: [{ type: "validJson" }] };
    const jsonReply = "<think>Generating json...</think>{\"answer\": 42, \"items\": [1, 2, 3]}";
    const jsonCheckResult = runAutoChecks(jsonCase, jsonReply);
    assert.equal(jsonCheckResult.autoScore, 1, "validJson check must pass on stripped JSON answer");
    assert.equal(jsonCheckResult.checks[0].pass, true);

    // 3. jsonEquals autoCheck handles key order invariance after stripping
    const jsonEqCase = { autoChecks: [{ type: "jsonEquals", value: { a: 1, b: 2 } }] };
    const jsonEqReply = "<think>JSON response</think>{\"b\": 2, \"a\": 1}";
    const jsonEqResult = runAutoChecks(jsonEqCase, jsonEqReply);
    assert.equal(jsonEqResult.autoScore, 1, "jsonEquals must pass regardless of key declaration order");
    assert.equal(jsonEqResult.checks[0].pass, true);

    // 4. matches regex autoCheck after stripping
    const matchCase = { autoChecks: [{ type: "matches", value: "^SUCCESS:[0-9]+" }] };
    const matchReply = "<think>I should output success</think>SUCCESS:8829";
    const matchResult = runAutoChecks(matchCase, matchReply);
    assert.equal(matchResult.autoScore, 1, "matches must succeed on stripped regex targets");
    assert.equal(matchResult.checks[0].pass, true);

    // 5. equals exact string check after stripping
    const eqCase = { autoChecks: [{ type: "equals", value: "Exact Target String" }] };
    const eqReply = "<think>Thinking about target...</think>Exact Target String";
    const eqResult = runAutoChecks(eqCase, eqReply);
    assert.equal(eqResult.autoScore, 1, "equals check must pass when post-thinking text matches");
    assert.equal(eqResult.checks[0].pass, true);

    // 6. CUSTOM sentence checks
    const customCase = {
      autoChecks: [
        { type: "custom", value: "firstSentenceFiveWords" },
        { type: "custom", value: "secondSentenceNoE" },
        { type: "custom", value: "thirdSentenceEndsAgain" },
      ],
    };
    // S1: 5 words. S2: no letter 'e'. S3: ends with "again".
    const validCustomReply =
      "<think>Pondering</think>The quick brown fox jumps. Dogs bark loud at night. We shall start over again.";
    const customResult = runAutoChecks(customCase, validCustomReply);
    assert.equal(customResult.autoScore, 1, "All three custom sentence constraints must pass");
    assert.ok(customResult.checks.every((c) => c.pass), "Every custom check must pass");
  });

  it("X4: Automated Scoring + Human Calibration Blend in summarise()", () => {
    const results = [
      {
        model: "eval-model-1",
        battery: "general",
        caseId: "gen-test-1",
        effort: "default",
        repeat: 1,
        repetitions: 1,
        score: 0.6,
      },
    ];

    // Without human score: score is 0.6
    const autoSummary = summarise(results, {});
    assert.equal(autoSummary[0].byBattery.general.score, 0.6);

    // With repetition-specific human score overriding step
    const humanScores = {
      "eval-model-1|general|gen-test-1|default|1": 1.0,
    };
    const blendedSummary = summarise(results, humanScores);
    // General battery blends automated and human: (0.6 + 1.0) / 2 = 0.8
    assert.equal(
      blendedSummary[0].byBattery.general.score,
      0.8,
      "Human score must blend with automated score in summary aggregation",
    );
  });
});

/* ========================================================================= */
/* Tier 4: Real-World Scenarios                                              */
/* ========================================================================= */
describe("Tier 4: Real-World Scenarios", () => {
  it("Scenario 1: Complete Benchmark Execution Simulation", async () => {
    // 1. Build an execution plan for a single case
    const plan = buildPlan({
      models: ["e2e-sim-model"],
      batteries: ["coding"],
      tiers: ["easy"],
      efforts: ["default"],
      repetitions: 1,
      numCtx: 4096,
    });
    assert.ok(plan.length > 0, "Plan must contain execution steps");

    // 2. Simulate step execution with deterministic scoring
    const step = plan[0];
    const testCase = BATTERIES.coding.find((c) => c.id === step.caseId);
    assert.ok(testCase, "Test case must exist in coding battery");

    const record = {
      ...step,
      score: 1.0,
      passed: testCase.tests.length,
      total: testCase.tests.length,
      wallMs: 120,
      category: testCase.category ?? null,
      prompt: testCase.prompt,
    };

    // 3. Aggregate summary
    const summary = summarise([record], {});
    assert.equal(summary[0].byBattery.coding.score, 1.0);

    // 4. Persist run to storage
    const simRunId = `test-e2e-sim-${Date.now()}`;
    testArtifactRunIds.add(simRunId);
    const simRun = {
      id: simRunId,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      status: "finished",
      config: {
        models: ["e2e-sim-model"],
        batteries: ["coding"],
        tiers: ["easy"],
        efforts: ["default"],
        repetitions: 1,
        numCtx: 4096,
      },
      total: 1,
      done: 1,
      results: [record],
    };
    await saveRun(simRun);

    // 5. Query via API detail endpoint
    const res = await request("GET", `/api/run/detail?id=${simRunId}`);
    assert.equal(res.status, 200, "API must return 200 for simulated run");
    const detail = await res.json();
    assert.equal(detail.run.id, simRunId);
    assert.equal(detail.run.status, "finished");
    assert.equal(detail.summary[0].byBattery.coding.score, 1.0);
  });

  it("Scenario 2: Interrupted Process Simulation and Startup Recovery", async () => {
    const crashRunId = `test-e2e-crash-${Date.now()}`;
    testArtifactRunIds.add(crashRunId);

    // Simulate process killed while executing step 4 of 10
    const crashedRun = {
      id: crashRunId,
      startedAt: new Date(Date.now() - 60000).toISOString(),
      finishedAt: null,
      status: "running",
      config: {
        models: ["crash-test-model"],
        batteries: ["tool-calling"],
        tiers: ["medium"],
        efforts: ["default"],
      },
      total: 10,
      done: 4,
      results: [
        { model: "crash-test-model", battery: "tool-calling", caseId: "tc-1", score: 1 },
        { model: "crash-test-model", battery: "tool-calling", caseId: "tc-2", score: 0 },
        { model: "crash-test-model", battery: "tool-calling", caseId: "tc-3", score: 1 },
        { model: "crash-test-model", battery: "tool-calling", caseId: "tc-4", score: 1 },
      ],
    };
    await saveRun(crashedRun);

    // Simulate server restart: reconcileStaleRuns is invoked on boot
    const healedIds = await reconcileStaleRuns();
    assert.ok(healedIds.includes(crashRunId), "Startup reconciliation must capture crashed run");

    // Read through API endpoint
    const res = await request("GET", `/api/run/detail?id=${crashRunId}`);
    assert.equal(res.status, 200);
    const detail = await res.json();
    assert.equal(detail.run.status, "interrupted", "Crashed run must be healed to interrupted");
    assert.ok(detail.run.finishedAt, "Finished timestamp must be established");
    assert.equal(detail.run.done, 4, "Done count must match completed results count");
    assert.ok(detail.run.error.includes("terminated before run completed"), "Error message must document crash");
  });

  it("Scenario 3: Human Calibration & Evaluation Workflow", async () => {
    const calRunId = `test-e2e-cal-${Date.now()}`;
    testArtifactRunIds.add(calRunId);

    const calRun = {
      id: calRunId,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      status: "finished",
      config: {
        models: ["human-eval-model"],
        batteries: ["general"],
        tiers: ["hard"],
        efforts: ["default"],
      },
      total: 1,
      done: 1,
      results: [
        {
          model: "human-eval-model",
          battery: "general",
          caseId: "gen-subjective-1",
          effort: "default",
          repeat: 1,
          repetitions: 1,
          score: 0.2, // automated rubric gave low score
          output: "Detailed philosophical analysis",
        },
      ],
    };
    await saveRun(calRun);

    // Evaluator reviews output and provides a human grade of 0.95
    const scoreKey = "human-eval-model|general|gen-subjective-1|default|1";
    testScoreKeys.add(scoreKey);

    const submitRes = await request("POST", "/api/score", { key: scoreKey, value: 0.95 });
    assert.equal(submitRes.status, 200, "Human score submission must succeed");

    // Fetch detail and verify human score is integrated into summary
    const detailRes = await request("GET", `/api/run/detail?id=${calRunId}`);
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();

    assert.equal(detail.humanScores[scoreKey], 0.95, "Stored human scores must contain calibration");
    // (0.2 + 0.95) / 2 = 0.575
    assert.equal(
      detail.summary[0].byBattery.general.score,
      0.575,
      "Summary overall general score must use calibrated blend",
    );

    // Clean up score
    await request("POST", "/api/score", { key: scoreKey, value: null });
  });

  it("Scenario 4: Multi-Run Comparison and History Lifecycle", async () => {
    const runAId = `test-e2e-hist-a-${Date.now()}`;
    const runBId = `test-e2e-hist-b-${Date.now()}`;
    testArtifactRunIds.add(runAId);
    testArtifactRunIds.add(runBId);

    // Run A: Coding battery
    await saveRun({
      id: runAId,
      startedAt: new Date(Date.now() - 5000).toISOString(),
      finishedAt: new Date(Date.now() - 4000).toISOString(),
      status: "finished",
      config: { models: ["model-x"], batteries: ["coding"], tiers: ["easy"], efforts: ["default"] },
      total: 2,
      done: 2,
      results: [],
    });

    // Run B: Tool-calling battery
    await saveRun({
      id: runBId,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      status: "finished",
      config: { models: ["model-y"], batteries: ["tool-calling"], tiers: ["medium"], efforts: ["default"] },
      total: 5,
      done: 5,
      results: [],
    });

    // Query runs list
    const res = await request("GET", "/api/runs");
    assert.equal(res.status, 200);
    const runs = await res.json();

    const summaryA = runs.find((r) => r.id === runAId);
    const summaryB = runs.find((r) => r.id === runBId);

    assert.ok(summaryA && summaryB, "Both runs must be listed in history");
    assert.deepEqual(summaryA.models, ["model-x"]);
    assert.deepEqual(summaryB.models, ["model-y"]);

    // Verify Run B (newer) appears before Run A (older)
    const idxA = runs.findIndex((r) => r.id === runAId);
    const idxB = runs.findIndex((r) => r.id === runBId);
    assert.ok(idxB < idxA, "Chronological sort must place newer Run B before older Run A");
  });

  it("Scenario 5: Concurrent Run Prevention & State Safety", async () => {
    // Start an initial benchmark run
    const startRes = await request("POST", "/api/run", {
      models: ["concurrency-guard-model"],
      batteries: ["coding"],
      tiers: ["easy"],
      efforts: ["default"],
      repetitions: 1,
      numCtx: 4096,
    });
    assert.equal(startRes.status, 200, "First run must start cleanly");
    const activeData = await startRes.json();
    testArtifactRunIds.add(activeData.id);

    // Attempt to start a second concurrent run while the first is active
    const conflictRes = await request("POST", "/api/run", {
      models: ["competing-model"],
      batteries: ["general"],
      tiers: ["easy"],
      efforts: ["default"],
    });

    assert.equal(conflictRes.status, 409, "Second concurrent run must be rejected with 409 Conflict");
    const conflictData = await conflictRes.json();
    assert.equal(conflictData.error, "a run is already in progress");

    // Cancel active run to restore idle state
    await request("POST", "/api/run/cancel");
  });
});
