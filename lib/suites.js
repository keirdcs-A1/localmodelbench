/**
 * Benchmark suite discovery.
 *
 * The three built-in suites are safe, fictional examples. Extra suites are
 * loaded from benchmarks/local/, which is gitignored as a directory. This
 * keeps the reusable runner public while letting each installation maintain a
 * private library of job-specific evaluations.
 */
import { readdir, readFile, writeFile, mkdir, unlink } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { loadWithLocalOverride } from "./load.js";
import { SUITES_DIR } from "./paths.js";
import { safetyCheck } from "./sandbox.js";
const VALID_KINDS = new Set(["tool-calling", "coding", "general", "build", "ladder"]);
const VALID_TIERS = new Set(["easy", "medium", "hard", "expert"]);

const toolLoad = await loadWithLocalOverride("../benchmarks/tool-calling.js", "../benchmarks/tool-calling.local.js");
const codingLoad = await loadWithLocalOverride("../benchmarks/coding.js", "../benchmarks/coding.local.js");
const buildLoad = await loadWithLocalOverride("../benchmarks/build.js", "../benchmarks/build.local.js");
const limitsLoad = await loadWithLocalOverride("../benchmarks/limits.js", "../benchmarks/limits.local.js");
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
    if (testCase.rewordings !== undefined && !(Array.isArray(testCase.rewordings) && testCase.rewordings.every((text) => typeof text === "string" && text.trim()))) {
      throw new Error(`case ${testCase.id}: rewordings must be a list of texts`);
    }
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
        testCase.answerRefuses ||
        testCase.answerMatches ||
        testCase.answerExcludes?.length ||
        testCase.answerEndsWithout
      );
      if (!hasConstraint) throw new Error(`tool-calling case ${testCase.id} must specify at least one tool scoring constraint`);
    } else if (raw.kind === "ladder") {
      if (typeof testCase.check !== "function" || !testCase.ladder || !(testCase.level >= 1)) throw new Error(`ladder case ${testCase.id} needs ladder, level and a check function`);
    } else if (raw.kind === "build") {
      if (!Array.isArray(testCase.rubric) || !testCase.rubric.length) throw new Error(`build case ${testCase.id} needs yes/no questions in rubric`);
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
    id: "limits",
    label: "Breaking point",
    description: "Four jobs that get harder in steps, to find where a model stops coping. Every level runs, whatever difficulty you tick",
    kind: "ladder",
    cases: limitsLoad.module.cases,
    local: limitsLoad.usingLocal,
  }, limitsLoad.usingLocal ? "benchmarks/limits.local.js" : "built-in"),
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
  validateSuite({
    id: "build",
    label: "Build",
    description: "One web page per task, which you try side by side and mark",
    kind: "build",
    cases: buildLoad.module.cases,
    local: buildLoad.usingLocal,
  }, buildLoad.usingLocal ? "benchmarks/build.local.js" : "built-in"),
];

const KNOWN_CHECKS = new Set(["maxSentences", "maxWords", "contains", "notContains", "matches", "notMatches", "equals", "validJson", "jsonEquals", "custom"]);

/**
 * Stricter rules for suites written as JSON (by the editor or by Claude). Test
 * calls are executed, so they get the same safety check as model code.
 */
function validateJsonSuite(raw, source) {
  const suite = validateSuite({ ...raw, local: true }, source);
  for (const testCase of suite.cases) {
    for (const test of suite.kind === "coding" ? testCase.tests : []) {
      const check = safetyCheck(test.call);
      if (!check.safe) throw new Error(`case ${testCase.id}: ${check.reason}`);
    }
    for (const check of suite.kind === "general" ? testCase.autoChecks ?? [] : []) {
      if (!KNOWN_CHECKS.has(check.type)) throw new Error(`case ${testCase.id} has unknown check type ${check.type}`);
      if (check.type === "matches" || check.type === "notMatches") new RegExp(check.value);
    }
  }
  return suite;
}

async function discoverLocalSuites() {
  let files;
  try {
    files = (await readdir(SUITES_DIR)).filter((file) => /\.(?:js|mjs|json)$/.test(file)).sort();
  } catch (error) {
    if (error?.code === "ENOENT") return { suites: [], errors: [] };
    throw error;
  }

  const suites = [];
  const errors = [];
  for (const file of files) {
    const source = `benchmarks/local/${file}`;
    try {
      const full = path.join(SUITES_DIR, file);
      if (file.endsWith(".json")) {
        suites.push(validateJsonSuite(JSON.parse(await readFile(full, "utf8")), source));
        continue;
      }
      const module = await import(pathToFileURL(full).href);
      const exported = module.suites ?? module.suite ?? module.default;
      for (const candidate of Array.isArray(exported) ? exported : [exported]) {
        suites.push(validateSuite({ ...candidate, local: true }, source));
      }
    } catch (error) {
      errors.push({ file: source, error: String(error.message ?? error) });
    }
  }
  return { suites, errors };
}

export const SUITES = {};
export const SUITE_META = [];
export const LOCAL_SUITE_ERRORS = [];

/** Re-read your own suites. JSON changes apply at once; edited .js files need a restart. */
export async function reloadSuites() {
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
  for (const id of Object.keys(SUITES)) delete SUITES[id];
  for (const suite of all) SUITES[suite.id] = suite;
  SUITE_META.splice(0, SUITE_META.length, ...all.map(({ cases, ...meta }) => ({ ...meta, caseCount: cases.length })));
  LOCAL_SUITE_ERRORS.splice(0, LOCAL_SUITE_ERRORS.length, ...local.errors);
}

const jsonPath = (id) => path.join(SUITES_DIR, `${id}.json`);

/** Validate and write one JSON suite. Throws with a readable reason. */
export async function saveJsonSuite(raw) {
  const { id, label, description, kind, cases } = raw ?? {};
  validateJsonSuite({ id, label, description, kind, cases }, "new suite");
  const existing = SUITES[id];
  if (existing && existing.source !== `benchmarks/local/${id}.json`) throw new Error(`the name ${id} is already taken`);
  await mkdir(SUITES_DIR, { recursive: true });
  await writeFile(jsonPath(id), JSON.stringify({ id, label, description, kind, cases }, null, 2), "utf8");
  await reloadSuites();
}

export async function deleteJsonSuite(id) {
  if (!SUITES[id] || SUITES[id].source !== `benchmarks/local/${id}.json`) throw new Error("only tests saved as JSON can be deleted here");
  await unlink(jsonPath(id));
  await reloadSuites();
}

await reloadSuites();
