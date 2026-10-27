/**
 * Benchmark suite discovery.
 *
 * The three built-in suites are safe, fictional examples. Extra suites are
 * loaded from benchmarks/local/, which is gitignored as a directory. This
 * keeps the reusable runner public while letting each installation maintain a
 * private library of job-specific evaluations.
 */
import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { loadWithLocalOverride } from "./load.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOCAL_DIR = path.join(ROOT, "benchmarks", "local");
const VALID_KINDS = new Set(["tool-calling", "coding", "general"]);
const VALID_TIERS = new Set(["easy", "medium", "hard"]);

const toolLoad = await loadWithLocalOverride("../benchmarks/tool-calling.js", "../benchmarks/tool-calling.local.js");
const codingLoad = await loadWithLocalOverride("../benchmarks/coding.js", "../benchmarks/coding.local.js");
const generalLoad = await loadWithLocalOverride("../benchmarks/general.js", "../benchmarks/general.local.js");

function validateSuite(raw, source) {
  if (!raw || typeof raw !== "object") throw new Error("suite export must be an object");
  if (!/^[a-z0-9][a-z0-9-]*$/.test(raw.id ?? "")) throw new Error(`invalid suite id ${JSON.stringify(raw.id)}`);
  if (!VALID_KINDS.has(raw.kind)) throw new Error(`suite ${raw.id} has unsupported kind ${JSON.stringify(raw.kind)}`);
  if (!Array.isArray(raw.cases) || !raw.cases.length) throw new Error(`suite ${raw.id} has no cases`);

  const ids = new Set();
  for (const testCase of raw.cases) {
    if (!testCase?.id || ids.has(testCase.id)) throw new Error(`suite ${raw.id} has a missing or duplicate case id`);
    if (!VALID_TIERS.has(testCase.tier)) throw new Error(`case ${testCase.id} has invalid tier ${JSON.stringify(testCase.tier)}`);
    if (typeof testCase.prompt !== "string" || !testCase.prompt.trim()) throw new Error(`case ${testCase.id} has no prompt`);
    if (raw.kind === "coding") {
      if (!Array.isArray(testCase.tests) || !testCase.tests.length) throw new Error(`coding case ${testCase.id} has no tests`);
      for (const t of testCase.tests) {
        if (!t || typeof t.call !== "string" || !t.call.trim() || !("expect" in t)) {
          throw new Error(`coding case ${testCase.id} has invalid test entry`);
        }
      }
    } else if (raw.kind === "tool-calling") {
      const hasConstraint = Boolean(
        testCase.expectNoTools ||
        (Array.isArray(testCase.expectTools) && testCase.expectTools.length > 0) ||
        (Array.isArray(testCase.forbidTools) && testCase.forbidTools.length > 0) ||
        testCase.forbidUnknownTools ||
        (testCase.expectArgs && typeof testCase.expectArgs === "object" && Object.keys(testCase.expectArgs).length > 0) ||
        (Array.isArray(testCase.answerContains) && testCase.answerContains.length > 0) ||
        testCase.answerRefuses
      );
      if (!hasConstraint) throw new Error(`tool-calling case ${testCase.id} must specify at least one tool scoring constraint`);
    } else if (raw.kind === "general") {
      const hasChecks = Boolean(
        (Array.isArray(testCase.autoChecks) && testCase.autoChecks.length > 0) ||
        (Array.isArray(testCase.rubric) && testCase.rubric.length > 0)
      );
      if (!hasChecks) throw new Error(`general case ${testCase.id} must specify autoChecks or rubric`);
      if (Array.isArray(testCase.autoChecks)) {
        for (const check of testCase.autoChecks) {
          if (!check || typeof check.type !== "string" || !check.type.trim()) {
            throw new Error(`general case ${testCase.id} has invalid autoCheck`);
          }
        }
      }
    }
    ids.add(testCase.id);
  }

  return {
    id: raw.id,
    label: raw.label || raw.id,
    description: raw.description || "",
    kind: raw.kind,
    cases: raw.cases,
    local: Boolean(raw.local),
    source,
  };
}

const builtIns = [
  validateSuite({
    id: "tool-calling",
    label: "Tool calling",
    description: "Tool choice, arguments, ordering and restraint",
    kind: "tool-calling",
    cases: toolLoad.module.cases,
    local: toolLoad.usingLocal,
  }, toolLoad.usingLocal ? "benchmarks/tool-calling.local.js" : "built-in"),
  validateSuite({
    id: "coding",
    label: "Coding",
    description: "Pure JavaScript functions executed against unit tests",
    kind: "coding",
    cases: codingLoad.module.cases,
    local: codingLoad.usingLocal,
  }, codingLoad.usingLocal ? "benchmarks/coding.local.js" : "built-in"),
  validateSuite({
    id: "general",
    label: "General",
    description: "Reasoning, instruction following, grounding and writing",
    kind: "general",
    cases: generalLoad.module.cases,
    local: generalLoad.usingLocal,
  }, generalLoad.usingLocal ? "benchmarks/general.local.js" : "built-in"),
];

async function discoverLocalSuites() {
  let files;
  try {
    files = (await readdir(LOCAL_DIR)).filter((file) => /\.(?:js|mjs)$/.test(file)).sort();
  } catch (error) {
    if (error?.code === "ENOENT") return { suites: [], errors: [] };
    throw error;
  }

  const suites = [];
  const errors = [];
  for (const file of files) {
    try {
      const module = await import(pathToFileURL(path.join(LOCAL_DIR, file)).href);
      const exported = module.suites ?? module.suite ?? module.default;
      const candidates = Array.isArray(exported) ? exported : [exported];
      for (const candidate of candidates) {
        suites.push(validateSuite({ ...candidate, local: true }, `benchmarks/local/${file}`));
      }
    } catch (error) {
      errors.push({ file: `benchmarks/local/${file}`, error: String(error.message ?? error) });
    }
  }
  return { suites, errors };
}

const local = await discoverLocalSuites();
const all = [...builtIns];
const ids = new Set(all.map((suite) => suite.id));
for (const suite of local.suites) {
  if (ids.has(suite.id)) {
    local.errors.push({ file: suite.source, error: `duplicate suite id ${suite.id}` });
    continue;
  }
  ids.add(suite.id);
  all.push(suite);
}

export const SUITES = Object.fromEntries(all.map((suite) => [suite.id, suite]));
export const SUITE_META = all.map(({ cases, ...meta }) => ({ ...meta, caseCount: cases.length }));
export const LOCAL_SUITE_ERRORS = local.errors;

