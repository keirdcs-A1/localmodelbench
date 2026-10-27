# Project: localmodelbench

## Architecture
`localmodelbench` is a lightweight, zero-external-dependency local LLM evaluation engine and benchmark suite for macOS and Linux. It interfaces with local Ollama instances via native `fetch`, executes multi-tier benchmark batteries (tool-calling, coding, general reasoning), supports repetition expansion with isolated model unloading, and persists results and human calibrations to disk.

### Module Boundaries & Data Flow
1. **Server & Storage Runtime (`server.js`, `lib/store.js`)**:
   - HTTP server exposing static web UI (`public/`) and JSON REST API (`/api/models`, `/api/suites`, `/api/run/start`, `/api/run/status`, `/api/run/cancel`, `/api/runs`, `/api/run/detail`, `/api/score`).
   - File storage persists runs as JSON in `results/` and human evaluations in `results/human-scores.json`.
   - Stale run reconciliation detects dead/interrupted processes on startup and on read, transitioning `status: "running"` to `"interrupted"` with timestamps and error metadata.
2. **Benchmark Batteries & Suite Discovery (`benchmarks/*.js`, `lib/suites.js`)**:
   - Three public batteries: `coding` (`benchmarks/coding.js`), `tool-calling` (`benchmarks/tool-calling.js`), and `general` (`benchmarks/general.js`).
   - Private local overrides and batteries dynamically discovered in `benchmarks/local/` and `benchmarks/*.local.js` via `lib/suites.js`.
   - Strict schema validation in `lib/suites.js` validates battery metadata, test case IDs, tiers (`easy`, `medium`, `hard`), prompts, coding assertions, and auto-checks.
3. **Execution Plan Builder & Runner (`lib/runner.js`, `lib/ollama.js`)**:
   - `buildPlan({ models, batteries, tiers, efforts, repetitions, numCtx })` builds deterministic Cartesian steps grouped by model to avoid GPU thrashing.
   - `runToolCase` conducts multi-step conversational tool execution loops against local mock tools.
   - `executePlan` runs steps sequentially, invoking `unloadModel` when switching active models.
4. **Scoring & Verification Engines (`lib/scoring.js`, `lib/sandbox.js`)**:
   - Deterministic auto-checks: `validJson`, `jsonEquals`, `matches`, `equals`, `custom` sentence checks, after stripping `<think>` tags.
   - Isolated JS sandbox execution in `lib/sandbox.js` with AST-free banned-token security checks.
   - Multi-requirement tool scoring with gate checks for forbidden/unknown tools.
5. **Operational Verification & Scripts (`scripts/privacy-check.js`)**:
   - Privacy boundary verifier ensuring local suites and run results are gitignored and untracked.
   - Hardened non-blocking execution against macOS Xcode license prompts and missing Homebrew paths.

---

## Feature Inventory
Every feature required by the user and discovered during Phase 0 Survey is cataloged below with its assigned milestone.

| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | Stale Run Reconciliation in Storage | Implement `reconcileRun` and `reconcileStaleRuns` in `lib/store.js` transitioning dead runs (`status: "running"`) to `"interrupted"`, populating `finishedAt`, `error`, and updating disk. | M1 | ORIGINAL_REQUEST §R1, Survey 1 & 3 |
| 2 | Server Startup & Read Reconciliation | Hook `reconcileStaleRuns` into `server.js` startup and pass `activeRunId` in `/api/runs` and `/api/run/detail` so active runs are preserved while dead runs are healed. | M1 | ORIGINAL_REQUEST §R1, Survey 1 |
| 3 | Server Executable Permissions | Set `server.js` file mode to `0755` (`chmod +x`) matching its `"bin"` declaration in `package.json` and git stage `100755`. | M1 | ORIGINAL_REQUEST §R1, Survey 1 & 3 |
| 4 | Non-Hanging Privacy Check on macOS | Enhance `scripts/privacy-check.js` with timeout, stdio isolation, CommandLineTools and Homebrew PATH fallbacks, and non-interactive git environment flags. | M1 | ORIGINAL_REQUEST §R1, Survey 1 & 3 |
| 5 | Zero External Dependencies Assurance | Maintain `"dependencies": {}` in `package.json` with 100% native Node.js APIs. | M1 | ORIGINAL_REQUEST §R1, Survey 1 |
| 6 | Saturated Medium-Tier Demotions | Demote trivial single-step medium cases (`tc-calendar-tomorrow-args`, `tc-email-search`, `tc-diary-with-date`, `tc-no-unprompted-remember`, `tc-writing-help`, `code-group-by`, `gen-no-invention`) to easy. | M2 | ORIGINAL_REQUEST §R2, TODO.local.md, Survey 2 |
| 7 | Saturated Hard-Tier Swaps to Medium | Swap medium-hard saturated cases (`code-debounce-logic`, `gen-tradeoff-judgement`, `tc-correction`, `tc-restraint-synthesis`, `tc-no-invented-tool`) down to medium. | M2 | ORIGINAL_REQUEST §R2, TODO.local.md, Survey 2 |
| 8 | Frontier Hard-Tier Cases Addition | Introduce genuine frontier capability ceiling cases: `code-topological-sort` (DAG resolution & cycle detection), `tc-dependent-calendar-email` (multi-round dependent parameter chaining), `gen-adversarial-extraction` (prompt injection resistance). | M2 | ORIGINAL_REQUEST §R2, TODO.local.md, Survey 2 |
| 9 | Strict Schema Validation Across All Kinds | Ensure all cases across `tool-calling`, `coding`, and `general` adhere to strict schemas, validate cleanly via `lib/suites.js`, and execute under test runners. | M2 | ORIGINAL_REQUEST §R2, Survey 2 |
| 10 | Stale Run Reconciliation Unit Tests | Create `test/store.test.js` verifying `reconcileRun`, `reconcileStaleRuns`, `listRuns`, `loadRun`, and active run exclusion. | M3 | ORIGINAL_REQUEST §R3, Survey 1 & 3 |
| 11 | Deterministic Scoring Auto-Checks Unit Tests | Expand `test/scoring.test.js` to cover `validJson`, `jsonEquals`, `matches`, `equals`, custom checks (`firstSentenceFiveWords`, `secondSentenceNoE`, `thirdSentenceEndsAgain`), and `stripThinking`. | M3 | ORIGINAL_REQUEST §R3, Survey 3 |
| 12 | Execution Plan Builder Unit Tests | Expand `test/runner.test.js` to cover default options (`repetitions=1`, `numCtx=16384`), repetition step expansion, context window preservation, multi-model/battery Cartesian products, and model grouping invariants. | M3 | ORIGINAL_REQUEST §R3, Survey 3 |
| 13 | Dual-Track Requirement-Driven E2E Test Suite | Build opaque-box E2E test suite covering Tiers 1-4 with >=11*N test cases, verifying CLI, API endpoints, run lifecycle, and scoring without implementation leaks; publish `TEST_READY.md`. | M-E2E | Project Pattern Dual Track |
| 14 | Final Verification: 100% E2E Pass & Adversarial Hardening | Execute full test suite via `npm test` and `npm run privacy-check` with 0 failures; conduct adversarial stress verification (Tier 5). | M4 | ORIGINAL_REQUEST §R3, Project Pattern |
| 15 | Repository & Git Hygiene Clean Commit | Stage all modified tracked files and untracked project source/test files (excluding `.agents/`) and create clear structured git commit(s). | M4 | ORIGINAL_REQUEST §R4, Survey 3 |

---

## Milestones

| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | Engine & Runtime Resilience | Features 1, 2, 3, 4, 5 (`lib/store.js`, `server.js`, `scripts/privacy-check.js`, `server.js` permissions, `package.json`) | none | DONE |
| M2 | Benchmark Recalibration & Schema Validation | Features 6, 7, 8, 9 (`benchmarks/coding.js`, `benchmarks/tool-calling.js`, `benchmarks/general.js`, `lib/suites.js`) | none | DONE |
| M3 | Unit Test Suite Expansion | Features 10, 11, 12 (`test/store.test.js`, `test/scoring.test.js`, `test/runner.test.js`) | M1, M2 | DONE |
| M-E2E | Requirement-Driven E2E Test Suite | Feature 13 (Independent opaque-box test suite across Tiers 1-4, `TEST_INFRA.md`, `TEST_READY.md`) | none | DONE |
| M4 | Final Integration, Adversarial Hardening & Git Hygiene | Features 14, 15 (100% E2E tests pass, Tier 5 adversarial checks, clean `npm run privacy-check`, git stage and commit) | M1, M2, M3, M-E2E | DONE |

---

## Interface Contracts

### `lib/store.js` ↔ `server.js`
- `reconcileRun(run: Object): boolean`:
  - If `run.status === "running"`, modifies in-place:
    * `status`: `"interrupted"`
    * `finishedAt`: `run.finishedAt || new Date().toISOString()`
    * `done`: `Array.isArray(run.results) ? run.results.length : (run.done ?? 0)`
    * `error`: `run.error || "Server process terminated before run completed"`
  - Returns `true` if modified, `false` otherwise.
- `reconcileStaleRuns({ activeRunId = null } = {}): Promise<string[]>`:
  - Iterates `results/*.json` (excluding `human-scores.json`), calls `reconcileRun(run)` on any file where `run.id !== activeRunId`, and persists changes. Returns list of reconciled IDs.
- `listRuns({ activeRunId = null } = {}): Promise<Array<RunSummary>>`:
  - Automatically reconciles stale files upon read, saves updates, and returns sorted run summaries.
- `loadRun(id: string, { activeRunId = null } = {}): Promise<Object|null>`:
  - If loaded run has `status === "running"` and `id !== activeRunId`, reconciles and saves before returning.

### `scripts/privacy-check.js` Runtime Contract
- Invoked via `npm run privacy-check`.
- Prepend `/opt/homebrew/bin` and `/usr/local/bin` to `PATH`.
- Set `DEVELOPER_DIR: "/Library/Developer/CommandLineTools"` if unset and available.
- Execute git child processes with `timeout: 10000`, `stdio: ["ignore", "pipe", "pipe"]`, `GIT_TERMINAL_PROMPT: "0"`, and `GIT_OPTIONAL_LOCKS: "0"`.
- Must exit with code `0` on clean privacy boundary, non-zero on failure, and NEVER hang.

### `benchmarks/*.js` ↔ `lib/suites.js`
- Each benchmark file exports `{ battery: string, cases: Array<Case> }`.
- Every `Case` must have:
  * `id`: matching `^[a-z0-9][a-z0-9-]*$`
  * `tier`: `"easy" | "medium" | "hard"`
  * `prompt`: non-empty string
- `coding` cases must have `tests: Array<{ call: string, expect: any }>`.
- `tool-calling` cases must specify tool constraints (`expectNoTools`, `expectTools`, `forbidTools`, `forbidUnknownTools`, `expectArgs`, `answerContains`, `answerRefuses`).
- `general` cases must specify `autoChecks: Array<AutoCheck>` and/or `rubric: string[]`.

---

## Code Layout
- `server.js`: Web server entry point (`0755` executable permissions)
- `package.json`: Project manifest (zero external dependencies, test/start scripts)
- `lib/`:
  - `lib/store.js`: Result storage, run loading, stale run reconciliation
  - `lib/runner.js`: Plan builder (`buildPlan`), tool execution loops, run orchestration
  - `lib/scoring.js`: Tool scoring, deterministic auto-checks, thinking tag stripping
  - `lib/suites.js`: Suite loader and validator
  - `lib/sandbox.js`: Isolated JS code execution sandbox
  - `lib/ollama.js`: Native fetch client for Ollama API
  - `lib/inventory.js`: Hardware inventory inspection
- `benchmarks/`:
  - `benchmarks/coding.js`: Coding battery benchmark cases
  - `benchmarks/tool-calling.js`: Tool-calling battery benchmark cases
  - `benchmarks/general.js`: General reasoning benchmark cases
- `scripts/`:
  - `scripts/privacy-check.js`: Git privacy boundary verification script
- `test/`:
  - `test/store.test.js`: Stale run reconciliation and storage tests
  - `test/scoring.test.js`: Deterministic scoring and auto-check tests
  - `test/runner.test.js`: Execution plan builder tests
  - `test/suites.test.js`: Suite discovery and metadata tests
  - `test/e2e.test.js`: Dual-track requirement-driven end-to-end verification
