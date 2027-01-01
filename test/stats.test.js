import { queueChatReply } from "./helpers/isolate.js";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import { scoreRange, tooClose } from "../lib/stats.js";
import { buildPlan, executePlan, summarise } from "../lib/runner.js";

test("the likely range matches published Wilson values", () => {
  const [low, high] = scoreRange(13 / 14, 14);
  assert.ok(Math.abs(low - 0.685) < 0.002 && Math.abs(high - 0.987) < 0.002, `${low} ${high}`);
  assert.equal(scoreRange(1, 14)[1], 1);
  assert.ok(scoreRange(1, 14)[0] < 0.8, "a perfect score on 14 questions is not proof of perfection");
  assert.equal(scoreRange(null, 14), null);
});

test("two models one question apart are too close to call", () => {
  const scores = (missed) => Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`q${i}`, i < missed ? 0 : 1]));
  assert.equal(tooClose(scores(0), scores(1)), true);
  assert.equal(tooClose(scores(0), scores(7)), false);
  assert.equal(tooClose({ a: 1 }, { a: 0 }), true, "one question settles nothing");
});

test("each repeat asks with a different seed", async () => {
  const seeds = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.url === "/api/chat") seeds.push(JSON.parse(body).options.seed);
    res.end(JSON.stringify({ message: { content: "x" }, done: true }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const before = process.env.OLLAMA_HOST;
  process.env.OLLAMA_HOST = `http://127.0.0.1:${server.address().port}`;
  try {
    const plan = buildPlan({ models: ["m"], batteries: ["general"], tiers: ["easy"], efforts: ["off"], repetitions: 3 });
    await executePlan(plan.slice(0, 3));
  } finally {
    process.env.OLLAMA_HOST = before;
    server.close();
  }
  assert.deepEqual(seeds, [42, 43, 44]);
});

test("passing two repeats out of three is not passing every time", async () => {
  const result = (caseId, repeat, score) => ({ model: "m", battery: "coding", suiteKind: "coding", caseId, effort: "off", tier: "easy", repeat, score });
  const [{ byBattery }] = summarise([1, 1, 0].map((s, i) => result("a", i + 1, s)).concat([1, 1, 1].map((s, i) => result("b", i + 1, s))));
  assert.equal(byBattery.coding.questions, 2);
  assert.equal(byBattery.coding.everyTime, 1);
  assert.equal(byBattery.coding.questionScores["a|off"], 0.6667);
});
