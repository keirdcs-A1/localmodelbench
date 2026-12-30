import { queueChatReply } from "./helpers/isolate.js";
import test from "node:test";
import assert from "node:assert/strict";

import { extractHtml, fixMessages } from "../lib/build.js";
import { draftTest } from "../lib/draft.js";
import { buildPlan, executePlan, summarise } from "../lib/runner.js";
import { summariseMarks } from "../lib/assessor.js";

const page = "```html\n<!doctype html><html><body>Hi</body></html>\n```";

test("the page is pulled out of a reply", () => {
  assert.match(extractHtml(`Here you go.\n${page}`), /^<!doctype html>/);
  assert.equal(extractHtml("I cannot build that."), "");
});

test("a fix request carries the errors and the failed questions", () => {
  const messages = fixMessages("Build it.", "<p>x</p>", ["x is not defined"], ["Can you delete?"]);
  assert.match(messages.at(-1).content, /x is not defined/);
  assert.match(messages.at(-1).content, /Can you delete\?/);
});

test("a built page waits for marks, then scores first shot and fixes separately", async () => {
  queueChatReply({ message: { content: page }, done: true });
  const [result] = await executePlan(buildPlan({ models: ["m"], batteries: ["build"], tiers: ["easy"], efforts: ["off"] }));
  assert.equal(result.score, null);
  assert.equal(result.needsHumanScore, true);
  assert.equal(summarise([result])[0].byBattery.build.pendingHumanScores, 1);

  const marks = (met) => summariseMarks(result.rubric, result.rubric.map((_, i) => ({ met: i < met })), "you");
  result.assessment = marks(1);
  result.fixes = [{ html: "<p>better</p>", assessment: marks(result.rubric.length) }];
  const build = summarise([result])[0].byBattery.build;
  assert.equal(build.score, 1 / result.rubric.length);
  assert.equal(build.fixedScore, 1);
});

test("a reply with no page scores nothing", async () => {
  queueChatReply({ message: { content: "Sorry." }, done: true });
  const [result] = await executePlan(buildPlan({ models: ["m"], batteries: ["build"], tiers: ["easy"], efforts: ["off"] }));
  assert.equal(result.score, 0);
});

test("a draft test comes back as a task and questions", async () => {
  queueChatReply({ message: { content: '{"prompt":"Write it.","rubric":["Is it short?"]}' }, done: true });
  assert.deepEqual(await draftTest({ examples: "one", model: "m" }), { prompt: "Write it.", rubric: ["Is it short?"] });
  queueChatReply({ message: { content: "no idea" }, done: true });
  await assert.rejects(draftTest({ examples: "one", model: "m" }), /usable draft/);
});
