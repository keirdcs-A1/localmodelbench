import { queueChatReply } from "./helpers/isolate.js";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import { judge, summariseMarks } from "../lib/assessor.js";
import { finalScore, summarise, assessorAgreement, BATTERIES, reloadSuites } from "../lib/runner.js";
import { saveJsonSuite, deleteJsonSuite, SUITES } from "../lib/suites.js";
import { buildReport } from "../lib/report.js";

const answer = { model: "m", battery: "general", suiteKind: "general", caseId: "c", effort: "off", runId: "run-1", score: 1, prompt: "Write it.", reply: "Done.", rubric: ["Is it short?", "Is it polite?"] };

test("a local assessor marks each criterion yes or no", async () => {
  queueChatReply({ message: { role: "assistant", content: 'Here: {"marks":[{"met":true},{"met":false,"reason":"curt"}]}' }, done: true });
  const mark = await judge(answer, { assessor: "local", model: "judge" });
  assert.equal(mark.score, 0.5);
  assert.equal(mark.items[1].reason, "curt");
});

test("a reply with the wrong number of marks is refused", async () => {
  queueChatReply({ message: { role: "assistant", content: '{"marks":[{"met":true}]}' }, done: true });
  await assert.rejects(judge(answer, { assessor: "local", model: "judge" }), /expected 2 marks/);
});

test("Jev probabilities become marks and close calls are flagged", async (t) => {
  let seen;
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    seen = { url: req.url, auth: req.headers.authorization, body: JSON.parse(body) };
    res.end(JSON.stringify({ model: "jev-test", answers: { c0: { noul: 0.97 }, c1: { noul: 0.55 } } }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.TYPESAFE_BASE_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.TYPESAFE_API_KEY = "test-key";
  t.after(() => { server.close(); delete process.env.TYPESAFE_API_KEY; delete process.env.TYPESAFE_BASE_URL; });

  const mark = await judge(answer, { assessor: "jev" });
  assert.equal(seen.url, "/v1/systemone");
  assert.equal(seen.auth, "Bearer test-key");
  assert.equal(seen.body.questions.c1.type, "noul");
  assert.ok(!JSON.stringify(seen.body).includes('"m"'), "the model name is not sent");
  assert.deepEqual([mark.score, mark.unsure], [1, 1]);
});

test("your mark beats the assessor's, and agreement is counted", () => {
  const marked = { ...answer, assessment: summariseMarks(answer.rubric, [{ met: false }, { met: false }], "claude") };
  const key = "run-1|m|general|c|off|1";
  assert.equal(finalScore(marked), 0.5);
  assert.equal(finalScore(marked, { [key]: 1 }), 1);
  assert.equal(finalScore(marked, { "m|general|c|off|1": 1 }), 0.5, "a mark from an older run is not reused");
  assert.deepEqual(assessorAgreement([marked], { [key]: 0 }), { compared: 1, agreed: 1 });
  const report = buildReport({ run: { startedAt: "2026-12-29", config: { batteries: ["general"] }, results: [marked] }, summary: summarise([marked]), suites: SUITES, sizes: { m: 4 * 1024 ** 3 } });
  assert.match(report, /Use m\./);
  assert.match(report, /4\.0 GB/);
});

test("JSON suites can be saved, run and deleted without a restart", async () => {
  const suite = { id: "my-writing", label: "My writing", kind: "general", cases: [{ id: "a", tier: "easy", prompt: "Say hello.", rubric: ["Is it a greeting?"] }] };
  await saveJsonSuite(suite);
  await reloadSuites();
  assert.equal(BATTERIES["my-writing"].length, 1);
  assert.equal(SUITES["my-writing"].local, true);
  await deleteJsonSuite("my-writing");
  await reloadSuites();
  assert.equal(BATTERIES["my-writing"], undefined);
});

test("JSON suites cannot smuggle in unsafe code or replace a built-in set", async () => {
  const unsafe = { id: "bad", kind: "coding", cases: [{ id: "a", tier: "easy", prompt: "x", tests: [{ call: "process.exit(1)", expect: 1 }] }] };
  await assert.rejects(saveJsonSuite(unsafe), /banned/);
  await assert.rejects(saveJsonSuite({ id: "general", kind: "general", cases: [{ id: "a", tier: "easy", prompt: "x", rubric: ["y"] }] }), /taken/);
  await assert.rejects(saveJsonSuite({ id: "../x", kind: "general", cases: [] }), /invalid suite id/);
  await assert.rejects(deleteJsonSuite("general"), /JSON/);
});
