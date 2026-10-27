# Test Infrastructure Specification: localmodelbench

## 1. Test Philosophy & Principles

The test strategy for `localmodelbench` is strictly **opaque-box** and **requirement-driven**. Testing validates the system through its external surfaces—CLI invocations, process signals, and HTTP REST interfaces—without coupling to internal implementation details.

### Core Principles
1. **Opaque-Box Boundary Testing**: Validate observable behavior through HTTP REST endpoints (`/api/*`), CLI executions (`server.js`), file persistence artifacts (`results/*.json`), and exit codes.
2. **Deterministic & Zero-Dependency Execution**: All tests leverage native Node.js testing infrastructure (`node:test`, `node:assert/strict`) without adding external runtime or development dependencies.
3. **Environment Resilience**: Tests run reliably across both sandboxed local environments and unrestricted CI environments, seamlessly using isolated child processes and native HTTP dispatch.
4. **Strict Isolation & State Cleanup**: Every test creates and manages its own unique state (isolated run identifiers, ephemeral score keys), cleans up artifacts immediately in teardown handlers, and never depends on test execution order.
5. **Progressive Testability & Anti-Facade Guarantee**: All tests assert real functional logic—HTTP status codes, payload structures, calculation values, state transitions, and disk modifications. No facade tests or always-passing stubs are permitted.

---

## 2. Feature Inventory & Coverage Mapping

| Feature # | Feature Name | Primary Interface | Target Tier | Coverage Goal |
|---|---|---|---|---|
| F1 | Server Startup & Process Lifecycle | CLI (`node server.js`), stdout banner, signals | Tier 1, Tier 4 | >= 5 assertions / subtests |
| F2 | CLI Invocations & Configuration | Shebang executable, port env vars, stdout | Tier 1 | >= 5 assertions / subtests |
| F3 | Health & System Metadata (`/api/health`) | HTTP GET `/api/health` | Tier 1, Tier 2 | >= 5 assertions / subtests |
| F4 | Model Inventory Inspection (`/api/models`) | HTTP GET `/api/models` | Tier 1, Tier 2 | >= 5 assertions / subtests |
| F5 | Benchmark Suite Discovery (`/api/suites`) | HTTP GET `/api/benchmarks`, `/api/health` suites | Tier 1, Tier 2 | >= 5 assertions / subtests |
| F6 | Run Listing & History (`/api/runs`) | HTTP GET `/api/runs` | Tier 1, Tier 3 | >= 5 assertions / subtests |
| F7 | Run Inspection & Summary (`/api/run/detail`) | HTTP GET `/api/run/detail?id=...` | Tier 1, Tier 2 | >= 5 assertions / subtests |
| F8 | Run Lifecycle Persistence & Polling | HTTP POST `/api/run`, GET `/api/run/status`, POST `/api/run/cancel` | Tier 1, Tier 2 | >= 5 assertions / subtests |
| F9 | Stale Run Reconciliation Engine | Storage read reconciliation, startup reconciliation, disk sync | Tier 1, Tier 3, Tier 4 | >= 5 assertions / subtests |
| F10 | Boundary & Input Validation | HTTP POST `/api/run`, `/api/score`, GET `/api/run/detail` | Tier 2 | >= 5 assertions / subtests |
| F11 | Plan Builder & Repetition Expansion | `buildPlan`, repetition math, context window propagation | Tier 3 | Cross-feature pairwise |
| F12 | Deterministic Scoring & Thinking Stripping | Auto-checks, `CUSTOM` rules, `<think>` removal | Tier 3 | Cross-feature pairwise |
| F13 | Complete End-to-End Simulation | Plan generation -> scoring -> summary -> disk | Tier 4 | Application scenario |
| F14 | Crash Simulation & Crash Recovery | Interrupted process -> startup recovery | Tier 4 | Application scenario |
| F15 | Human Calibration & Scoring Integration | Human score overrides -> summary recalculation | Tier 4 | Application scenario |

---

## 3. Test Architecture & Runner Setup

### 3.1 Test Framework
- **Test Runner**: Node.js native test runner (`node:test`), invoked via `node --test test/e2e.test.js`.
- **Assertion Library**: Native Node.js strict assertion library (`node:assert/strict`).
- **ESM Native**: 100% ECMAScript Modules (`import test, { describe, it, before, after } from "node:test"`).

### 3.2 Process & Request Execution Models
The E2E suite employs two complementary invocation mechanisms to maximize fidelity and resilience:
1. **Isolated CLI Process Spawning**:
   - Uses `node:child_process.spawn` with `process.execPath`.
   - Tests binary execution permissions, shebang viability, startup stdout banners, custom port binding, and clean signal handling (`SIGTERM` / `SIGINT`).
2. **In-Memory Native HTTP Dispatch**:
   - Obtains the active server instance from `server.js` and dispatches requests through native `http.IncomingMessage` and `http.ServerResponse` streams.
   - Executes full HTTP request lifecycles (URL parsing, routing, body parsing, JSON generation, static file serving, error handling) with zero network permission overhead, ensuring 100% reliability in sandboxed local environments.

### 3.3 Storage Isolation & Clean Teardown
- All test runs generated during E2E testing use predictable test-prefixed IDs (`test-e2e-run-*`).
- Teardown hooks scan `results/` and safely remove all test artifacts while leaving baseline benchmark records intact.
- Ephemeral human calibration scores used during testing are cleaned up immediately via `saveHumanScore(key, null)`.

---

## 4. Test Tiers & Coverage Thresholds

### Tier 1: Feature Coverage (Core Capabilities)
- **Threshold**: >= 5 distinct assertions / test cases per core feature.
- **Coverage Scope**:
  1. Server Startup and Graceful Shutdown (banner detection, port allocation, signal termination).
  2. CLI Executable Permissions & Invocation (shebang execution, custom `PORT` environment overrides).
  3. System Health API (`/api/health`: ping status, suite lists, battery names, tiers, efforts).
  4. Model Inspection API (`/api/models`: model discovery, hardware inventory, role mappings).
  5. Suite & Benchmark Discovery (`/api/benchmarks` and `/api/health` suites metadata).
  6. Run History Listing (`/api/runs`: array output, sort order, summary schemas).
  7. Run Detail API (`/api/run/detail`: detailed run breakdown, summary metrics, human scores).
  8. Run Lifecycle Persistence (run creation, disk persistence, polling status, active run cancellation).
  9. Stale Run Reconciliation (detecting orphaned `"running"` records, transitioning to `"interrupted"`, populating `finishedAt` and `done`, persisting updates).

### Tier 2: Boundary & Corner Cases (Robustness & Defense)
- **Threshold**: >= 5 distinct edge cases per interface.
- **Coverage Scope**:
  1. Empty Configuration Handling: POST `/api/run` with `{}` returns 400 with descriptive error message.
  2. Missing Dimension Boundaries: Missing models, batteries, tiers, or efforts individually rejected with 400.
  3. Non-Existent & Malformed Run IDs: GET `/api/run/detail?id=non-existent-uuid` returns 404; empty or invalid IDs handled gracefully.
  4. Repetition Bounds: Repetitions outside `[1, 5]` (0, -1, 6, 100, non-integer) rejected with 400.
  5. Context Window Bounds (`numCtx`): Values < 2048 or > 262144 (or non-integers) rejected with 400.
  6. Path Traversal & Missing Static Files: Requests for missing static files return 404; path traversal attempts outside `public/` return 403 Forbidden.
  7. Human Score Value Bounds: POST `/api/score` with values < 0, > 1, or non-numeric rejected with 400; missing key rejected with 400.

### Tier 3: Cross-Feature Interactions (Pairwise & Integration)
- **Threshold**: Cross-module verification covering state interplay between independent subsystems.
- **Coverage Scope**:
  1. **Plan Builder + Repetition + Context Window**: Verifies Cartesian product step expansion, 1-to-N repeat indexing, model grouping invariants (all steps for Model A precede Model B to prevent GPU thrashing), and context token preservation.
  2. **Storage Persistence + Stale Reconciliation + Run List**: Verifies that orphaned runs written to disk are automatically detected, healed to `"interrupted"`, written to storage, and accurately reflected in subsequent `listRuns` queries without affecting active or finished runs.
  3. **AutoChecks + Thinking Tag Stripping**: Verifies that LLM responses containing `<think>...</think>` or `<thinking>...</thinking>` reasoning tokens have those tokens completely stripped prior to running deterministic validations (`validJson`, `jsonEquals`, `matches`, `equals`, and `CUSTOM` sentence constraints).
  4. **Automated Scoring + Human Calibration Blend**: Verifies that `summarise` incorporates repetition-specific human scores over automated results, reporting correct aggregated means and gate indicators.

### Tier 4: Real-World Application Scenarios
- **Threshold**: >= 5 complete multi-step user workflows.
- **Coverage Scope**:
  - **Scenario 1: Full Benchmark Execution Simulation**: Plan generation across multiple dimensions -> step execution -> scoring -> metric aggregation -> disk persistence -> API retrieval.
  - **Scenario 2: Interrupted Process Recovery & Startup Healing**: A benchmark process is unexpectedly killed mid-run; on subsequent server boot, the orphaned run is healed from `"running"` to `"interrupted"` with timestamps and exact done counts intact.
  - **Scenario 3: Human Calibration & Evaluation Workflow**: Complete benchmark run is loaded, evaluator inspects results, assigns human scores to specific repetition steps via `/api/score`, and verifies summary reflects updated calibrated scores.
  - **Scenario 4: Multi-Model Run Comparison & History Audit**: Multiple benchmark runs with varying model configurations and repetition counts are submitted, persisted, listed chronologically, and audited for comparative scores.
  - **Scenario 5: Concurrent Run Prevention**: An active run blocks secondary execution attempts with HTTP 409 Conflict, preserving local GPU VRAM from concurrent memory contention.

---

## 5. Verification Command & Success Criteria

### Command
```bash
PATH="/opt/homebrew/bin:$PATH" node --test test/e2e.test.js
```

### Success Criteria
- 100% test pass rate (0 failures, 0 errors).
- Zero external runtime dependencies in `package.json`.
- All temporary test artifacts cleaned up upon completion.
