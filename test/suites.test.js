import "./helpers/isolate.js";
import test from "node:test";
import assert from "node:assert/strict";

import { SUITES, SUITE_META } from "../lib/suites.js";

test("built-in suites are always available", () => {
  for (const id of ["tool-calling", "coding", "general"]) {
    assert.ok(SUITES[id]);
    assert.ok(SUITES[id].cases.length > 0);
  }
});

test("suite metadata never exposes case prompts", () => {
  assert.ok(SUITE_META.length >= 3);
  assert.ok(SUITE_META.every((suite) => !("cases" in suite)));
});
