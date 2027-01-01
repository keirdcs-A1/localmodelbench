import { queueChatReply } from "./helpers/isolate.js";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import { chat } from "../lib/ollama.js";
import { buildPlan, executePlan, summarise } from "../lib/runner.js";
import { cutOff, explain, whyUnfinished } from "../lib/unfinished.js";
import { buildReport } from "../lib/report.js";
import { SUITES } from "../lib/suites.js";

test("a reply cut off by the clock keeps what the model had written", async () => {
  // Sends half a streamed reply, then goes quiet.
  const server = http.createServer((req, res) => {
    res.write('{"message":{"content":"","thinking":"Let me "}}\n{"message":{"content":"","thi');
    res.write('nking":"think"}}\n');
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const before = process.env.OLLAMA_HOST;
  process.env.OLLAMA_HOST = `http://127.0.0.1:${server.address().port}`;
  try {
    await assert.rejects(chat({ model: "m", messages: [], timeoutMs: 300 }), (error) => {
      assert.equal(error.name, "AbortError");
      assert.deepEqual(error.partial, { content: "", thinking: "Let me think", tokens: 2 });
      return true;
    });
  } finally {
    process.env.OLLAMA_HOST = before;
    server.closeAllConnections();
    server.close();
  }
});

test("the reason an answer never arrived is put in words", () => {
  const stuck = cutOff("time", { thinking: "Wait, let me check the third paragraph again, because the word order may be wrong here. ".repeat(6), tokens: 41000 });
  assert.equal(stuck.stage, "thinking");
  assert.equal(stuck.looping, true);
  assert.equal(explain({ wallMs: 600000, cutOff: stuck }, "time"), "ran out of time after 10 min, still thinking after about 41,000 tokens, repeating itself");
  assert.equal(cutOff("length", { content: "<think>hmm" }).stage, "thinking");
  assert.equal(cutOff("length", { content: "Here is the answer" }).stage, "answering");
  assert.equal(whyUnfinished({ failed: true, error: "The operation was aborted" }, true), "time", "older runs");
  assert.equal(whyUnfinished({ failed: true, error: "Ollama /api/chat returned 500" }, true), "error");
});

test("a timeout is a failure on a ladder and an error is not", async () => {
  const [step] = buildPlan({ models: ["m"], batteries: ["limits"], tiers: ["easy"], efforts: ["off"] }).filter((s) => s.ladder === "rules");
  queueChatReply({ message: { content: "", thinking: "hmm" }, done: true, done_reason: "length", eval_count: 16384 });
  const [ran] = await executePlan([step]);
  assert.equal(ran.unanswered, true);
  assert.equal(ran.cutOff.stage, "thinking");
  const good = { ...ran, cutOff: undefined, unanswered: false, doneReason: "stop", reply: "x", score: 1 };
  const broken = { ...ran, cutOff: undefined, failed: true, error: "Ollama stopped: out of memory" };
  const holds = (...results) => summarise(results)[0].byBattery.limits.ladders[0];
  assert.equal(holds(good, ran).holds, 0);
  assert.equal(holds(good, ran).levels[0].unfinished, 1);
  assert.equal(holds(good, broken).holds, 1, "the error says nothing about the model");
  assert.equal(holds(broken).holds, 0);
});

test("effectiveness and efficiency are reported side by side", () => {
  const row = (model, caseId, score, wallMs, completionTokens) => ({ model, battery: "coding", suiteKind: "coding", caseId, tier: "easy", effort: "off", repeat: 1, reply: "x", code: "x", score, wallMs, completionTokens });
  const results = [1, 2, 3, 4].flatMap((n) => [row("careful", `q${n}`, 1, 60000, 4000), row("quick", `q${n}`, n > 1 ? 1 : 0, 6000, 300)]);
  const summary = summarise(results);
  const quick = summary.find((s) => s.model === "quick").byBattery.coding;
  assert.equal(quick.msPerRight, 8000, "the wrong answer's time is part of the cost");
  assert.equal(quick.tokensPerRight, 400);
  const report = buildReport({ run: { startedAt: "2026-12-31", config: { batteries: ["coding"] }, results }, summary, suites: SUITES });
  assert.match(report, /Most effective: careful, 100%\. Most efficient: quick, 8s for each right answer against 60s, scoring 75%\./);
});

test("costs on a ladder are compared on the levels both models held", () => {
  const row = (model, level, score, wallMs) => ({ model, battery: "limits", suiteKind: "ladder", ladder: "rules", ladderLabel: "Rules", caseId: `rules-${level}`, level, levelLabel: "x", ladderTop: 9, effort: "off", repeat: 1, reply: "x", score, wallMs, completionTokens: 10 });
  const summary = summarise([row("far", 1, 1, 1000), row("far", 2, 1, 2000), row("far", 3, 1, 90000), row("near", 1, 1, 500), row("near", 2, 1, 700), row("near", 3, 0, 100)]);
  const shared = Object.fromEntries(summary.map((s) => [s.model, s.byBattery.limits.ladders[0].shared]));
  assert.deepEqual(shared.far, { levels: 2, ms: 3000, tokens: 20 });
  assert.deepEqual(shared.near, { levels: 2, ms: 1200, tokens: 20 });
});

test("tokens are the limit on every answer, so a slow computer is not marked down", async () => {
  const bodies = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.url === "/api/chat") bodies.push(JSON.parse(body));
    res.end(JSON.stringify({ message: { content: "x" }, done: true }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const before = process.env.OLLAMA_HOST;
  process.env.OLLAMA_HOST = `http://127.0.0.1:${server.address().port}`;
  try {
    const plan = buildPlan({ models: ["m"], batteries: ["limits"], tiers: ["easy"], efforts: ["off"], numCtx: 16384 });
    await executePlan([plan.find((s) => s.caseId === "rules-1"), plan.find((s) => s.caseId === "rules-6")]);
  } finally {
    process.env.OLLAMA_HOST = before;
    server.close();
  }
  assert.deepEqual(bodies.map((b) => b.options.num_predict), [16384, 32768]);
});
