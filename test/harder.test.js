import "./helpers/isolate.js";
import test from "node:test";
import assert from "node:assert/strict";

import { SUITES } from "../lib/suites.js";
import { runCodeTests } from "../lib/sandbox.js";
import { runAutoChecks, scoreToolCase } from "../lib/scoring.js";
import { executeTool } from "../lib/fixtures.js";

const find = (suite, id) => SUITES[suite].cases.find((c) => c.id === id);

const splitPence = `function splitPence(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!weights.length || weights.some((w) => w < 0) || !sum) return null;
  const size = Math.abs(total);
  const exact = weights.map((w) => (size * w) / sum);
  const out = exact.map(Math.floor);
  const order = exact.map((x, i) => [x - out[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const spare = size - out.reduce((a, b) => a + b, 0);
  for (let k = 0; k < spare; k += 1) out[order[k][1]] += 1;
  return total < 0 ? out.map((v) => (v ? -v : 0)) : out;
}`;

const evaluate = `function evaluate(expr) {
  const tokens = expr.match(/\\d+(\\.\\d+)?|[-+*/^()]|\\S/g) || [];
  let i = 0, bad = false;
  const peek = () => tokens[i];
  const sum = () => { let v = term(); while (peek() === "+" || peek() === "-") { const op = tokens[i++]; const r = term(); v = op === "+" ? v + r : v - r; } return v; };
  const term = () => { let v = unary(); while (peek() === "*" || peek() === "/") { const op = tokens[i++]; const r = unary(); if (op === "/" && r === 0) bad = true; v = op === "*" ? v * r : v / r; } return v; };
  const unary = () => { if (peek() === "-") { i++; return -unary(); } return power(); };
  const power = () => { const v = atom(); if (peek() === "^") { i++; return v ** unary(); } return v; };
  const atom = () => { const t = tokens[i++]; if (t === "(") { const v = sum(); if (tokens[i++] !== ")") bad = true; return v; } if (!/^\\d/.test(t || "")) { bad = true; return 0; } return Number(t); };
  if (!tokens.length) return null;
  const v = sum();
  return bad || i !== tokens.length ? null : v;
}`;

test("harder coding cases accept a correct answer and mark down a naive one", async () => {
  for (const [id, good, naive] of [
    ["code-split-pence", splitPence, "function splitPence(t, w) { return w.map(() => Math.floor(t / w.length)); }"],
    ["code-evaluate", evaluate, "function evaluate(e) { return null; }"],
  ]) {
    const { tests } = find("coding", id);
    assert.equal((await runCodeTests(good, tests)).score, 1, id);
    assert.ok((await runCodeTests(naive, tests)).score < 1, id);
  }
});

test("harder general cases accept the right facts and reject wrong ones", () => {
  for (const id of ["gen-superseded-figures", "gen-schedule-puzzle"]) {
    const testCase = find("general", id);
    const right = JSON.stringify(testCase.autoChecks.find((c) => c.type === "jsonEquals").value);
    assert.equal(runAutoChecks(testCase, right).autoScore, 1, id);
    assert.ok(runAutoChecks(testCase, "{}").autoScore < 1, id);
  }
});

test("harder tool cases can be passed with the invented data", () => {
  const days = ["2026-03-09", "2026-03-10", "2026-03-11"].map((date) => ({ name: "get_diary", arguments: { date } }));
  const three = scoreToolCase(find("tool-calling", "tc-three-day-check"), { toolCalls: days, reply: "Monday and Wednesday checked." });
  assert.equal(three.score, 1);

  const join = find("tool-calling", "tc-join-reminder-email");
  const calls = [{ name: "read_reminders", arguments: {} }, { name: "read_email", arguments: {} }];
  assert.ok(executeTool("read_email", {}).includes("slide 9") || executeTool("read_email", {}).includes("Slide 9"), "fixtures hold the answer");
  assert.equal(scoreToolCase(join, { toolCalls: calls, reply: "It is for the revenue split, slide 9." }).score, 1);
  assert.ok(scoreToolCase(join, { toolCalls: [], reply: "No idea." }).score < 1);
});
