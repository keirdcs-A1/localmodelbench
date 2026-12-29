import "./helpers/isolate.js";
import test from "node:test";
import assert from "node:assert/strict";

import { runAutoChecks, stripThinking, scoreToolCase, blendGeneralScore } from "../lib/scoring.js";
import { cases as toolCases } from "../benchmarks/tool-calling.js";

/* ------------------------- original tests ------------------------- */

test("structured output checks are deterministic", () => {
  const exact = { ok: true, count: 2 };
  const result = runAutoChecks(
    {
      autoChecks: [
        { type: "validJson" },
        { type: "jsonEquals", value: exact },
        { type: "matches", value: "count" },
      ],
    },
    JSON.stringify(exact),
  );
  assert.equal(result.autoScore, 1);
});

test("invalid JSON fails without throwing", () => {
  const result = runAutoChecks({ autoChecks: [{ type: "validJson" }] }, "not json");
  assert.equal(result.autoScore, 0);
  assert.match(result.checks[0].detail, /not valid JSON/);
});

/* ------------------------- validJson ------------------------- */

test("validJson: passes on valid JSON object, array, string, number, boolean", () => {
  // Object
  const objRes = runAutoChecks({ autoChecks: [{ type: "validJson" }] }, '{"name":"benchmark","score":100}');
  assert.equal(objRes.autoScore, 1);
  assert.equal(objRes.checks[0].pass, true);

  // Array
  const arrRes = runAutoChecks({ autoChecks: [{ type: "validJson" }] }, '["apple", 42, true, null]');
  assert.equal(arrRes.autoScore, 1);
  assert.equal(arrRes.checks[0].pass, true);

  // String primitive
  const strRes = runAutoChecks({ autoChecks: [{ type: "validJson" }] }, '"hello world"');
  assert.equal(strRes.autoScore, 1);
  assert.equal(strRes.checks[0].pass, true);

  // Number primitive
  const numRes = runAutoChecks({ autoChecks: [{ type: "validJson" }] }, "3.14159");
  assert.equal(numRes.autoScore, 1);
  assert.equal(numRes.checks[0].pass, true);

  // Boolean primitives
  const trueRes = runAutoChecks({ autoChecks: [{ type: "validJson" }] }, "true");
  assert.equal(trueRes.autoScore, 1);
  const falseRes = runAutoChecks({ autoChecks: [{ type: "validJson" }] }, "false");
  assert.equal(falseRes.autoScore, 1);
});

test("validJson: fails on malformed JSON with detail 'answer was not valid JSON'", () => {
  const malformedInputs = [
    "{ unquotedKey: 1 }",
    '{"trailing": "comma", }',
    "undefined",
    "{ openBraceOnly",
    "Plain text response with no JSON",
  ];

  for (const input of malformedInputs) {
    const res = runAutoChecks({ autoChecks: [{ type: "validJson" }] }, input);
    assert.equal(res.autoScore, 0, `Failed for input: ${input}`);
    assert.equal(res.checks[0].pass, false);
    assert.equal(res.checks[0].detail, "answer was not valid JSON");
  }
});

/* ------------------------- jsonEquals ------------------------- */

test("jsonEquals: passes on deep matching objects regardless of key order", () => {
  const expected = { alpha: 1, beta: { gamma: "test", delta: [1, 2] } };
  // Reverse key order in raw JSON
  const raw = '{"beta":{"delta":[1,2],"gamma":"test"},"alpha":1}';
  const res = runAutoChecks({ autoChecks: [{ type: "jsonEquals", value: expected }] }, raw);
  assert.equal(res.autoScore, 1);
  assert.equal(res.checks[0].pass, true);
  assert.equal(res.checks[0].detail, "");
});

test("jsonEquals: passes on nested arrays and primitives", () => {
  const expected = [1, { a: "two" }, [3, 4]];
  const raw = JSON.stringify([1, { a: "two" }, [3, 4]]);
  const res = runAutoChecks({ autoChecks: [{ type: "jsonEquals", value: expected }] }, raw);
  assert.equal(res.autoScore, 1);
  assert.equal(res.checks[0].pass, true);
});

test("jsonEquals: fails on mismatched values, keys, and array order", () => {
  const expected = { a: 1, b: 2 };

  // Mismatched value
  const valMismatch = runAutoChecks({ autoChecks: [{ type: "jsonEquals", value: expected }] }, '{"a": 1, "b": 3}');
  assert.equal(valMismatch.autoScore, 0);
  assert.equal(valMismatch.checks[0].pass, false);
  assert.equal(valMismatch.checks[0].detail, "JSON value did not match");

  // Extra key
  const extraKey = runAutoChecks({ autoChecks: [{ type: "jsonEquals", value: expected }] }, '{"a": 1, "b": 2, "c": 3}');
  assert.equal(extraKey.autoScore, 0);
  assert.equal(extraKey.checks[0].detail, "JSON value did not match");

  // Missing key
  const missingKey = runAutoChecks({ autoChecks: [{ type: "jsonEquals", value: expected }] }, '{"a": 1}');
  assert.equal(missingKey.autoScore, 0);
  assert.equal(missingKey.checks[0].detail, "JSON value did not match");

  // Array order difference
  const arrExpected = { items: [1, 2] };
  const arrOrderMismatch = runAutoChecks(
    { autoChecks: [{ type: "jsonEquals", value: arrExpected }] },
    '{"items": [2, 1]}',
  );
  assert.equal(arrOrderMismatch.autoScore, 0);
  assert.equal(arrOrderMismatch.checks[0].detail, "JSON value did not match");
});

test("jsonEquals: fails on non-JSON gracefully without throwing", () => {
  const res = runAutoChecks({ autoChecks: [{ type: "jsonEquals", value: { target: 1 } }] }, "not valid json text");
  assert.equal(res.autoScore, 0);
  assert.equal(res.checks[0].pass, false);
  assert.equal(res.checks[0].detail, "answer was not valid JSON");
});

/* ------------------------- matches ------------------------- */

test("matches: passes regex match (case-insensitive by default) and respects custom flags", () => {
  // Case-insensitive by default
  const resDefault = runAutoChecks(
    { autoChecks: [{ type: "matches", value: "hello [a-z]+" }] },
    "Why HELLO WORLD there!",
  );
  assert.equal(resDefault.autoScore, 1);
  assert.equal(resDefault.checks[0].pass, true);

  // Case-sensitive flag
  const resFlagFail = runAutoChecks(
    { autoChecks: [{ type: "matches", value: "hello [a-z]+", flags: "" }] },
    "Why HELLO WORLD there!",
  );
  assert.equal(resFlagFail.autoScore, 0);
  assert.equal(resFlagFail.checks[0].pass, false);
  assert.equal(resFlagFail.checks[0].detail, "did not match the required pattern");

  const resFlagPass = runAutoChecks(
    { autoChecks: [{ type: "matches", value: "hello [a-z]+", flags: "" }] },
    "Why hello world there!",
  );
  assert.equal(resFlagPass.autoScore, 1);
  assert.equal(resFlagPass.checks[0].pass, true);
});

test("matches: fails when unmatched with detail 'did not match the required pattern'", () => {
  const res = runAutoChecks(
    { autoChecks: [{ type: "matches", value: "^exact match$" }] },
    "not quite an exact match at all",
  );
  assert.equal(res.autoScore, 0);
  assert.equal(res.checks[0].pass, false);
  assert.equal(res.checks[0].detail, "did not match the required pattern");
});

/* ------------------------- equals ------------------------- */

test("equals: passes exact trimmed match and fails on casing or extra words", () => {
  // Passes exact trimmed match
  const resPass = runAutoChecks({ autoChecks: [{ type: "equals", value: "  target answer  " }] }, "target answer");
  assert.equal(resPass.autoScore, 1);
  assert.equal(resPass.checks[0].pass, true);

  // Fails on casing
  const resCase = runAutoChecks({ autoChecks: [{ type: "equals", value: "target answer" }] }, "Target Answer");
  assert.equal(resCase.autoScore, 0);
  assert.equal(resCase.checks[0].pass, false);
  assert.equal(resCase.checks[0].detail, "answer was not an exact match");

  // Fails on extra words
  const resExtra = runAutoChecks(
    { autoChecks: [{ type: "equals", value: "target answer" }] },
    "The target answer is here",
  );
  assert.equal(resExtra.autoScore, 0);
  assert.equal(resExtra.checks[0].detail, "answer was not an exact match");
});

/* ------------------------- custom ------------------------- */

test("custom: firstSentenceFiveWords passes on exactly 5 words and fails otherwise", () => {
  const passRes = runAutoChecks(
    { autoChecks: [{ type: "custom", value: "firstSentenceFiveWords" }] },
    "The quick brown fox jumps. More words follow later.",
  );
  assert.equal(passRes.autoScore, 1);
  assert.equal(passRes.checks[0].pass, true);

  // 4 words fails
  const fourRes = runAutoChecks(
    { autoChecks: [{ type: "custom", value: "firstSentenceFiveWords" }] },
    "Quick brown fox jumps. More words follow later.",
  );
  assert.equal(fourRes.autoScore, 0);
  assert.equal(fourRes.checks[0].pass, false);

  // 6 words fails
  const sixRes = runAutoChecks(
    { autoChecks: [{ type: "custom", value: "firstSentenceFiveWords" }] },
    "The quick big brown fox jumps. More words follow later.",
  );
  assert.equal(sixRes.autoScore, 0);
  assert.equal(sixRes.checks[0].pass, false);
});

test("custom: secondSentenceNoE passes when second sentence lacks 'e' and fails when present", () => {
  // Second sentence has no 'e'
  const passRes = runAutoChecks(
    { autoChecks: [{ type: "custom", value: "secondSentenceNoE" }] },
    "First sentence here. A big brown dog ran away. Third sentence.",
  );
  assert.equal(passRes.autoScore, 1);
  assert.equal(passRes.checks[0].pass, true);

  // Second sentence contains 'e'
  const failRes = runAutoChecks(
    { autoChecks: [{ type: "custom", value: "secondSentenceNoE" }] },
    "First sentence here. The big brown dog barked. Third sentence.",
  );
  assert.equal(failRes.autoScore, 0);
  assert.equal(failRes.checks[0].pass, false);

  // Missing second sentence
  const missingRes = runAutoChecks(
    { autoChecks: [{ type: "custom", value: "secondSentenceNoE" }] },
    "Just a single sentence.",
  );
  assert.equal(missingRes.autoScore, 0);
  assert.equal(missingRes.checks[0].pass, false);
});

test("custom: thirdSentenceEndsAgain passes when third sentence ends in 'again'", () => {
  const passRes = runAutoChecks(
    { autoChecks: [{ type: "custom", value: "thirdSentenceEndsAgain" }] },
    "Sentence one. Sentence two. It started to rain again.",
  );
  assert.equal(passRes.autoScore, 1);
  assert.equal(passRes.checks[0].pass, true);

  // Passes with exclamation
  const exclaimRes = runAutoChecks(
    { autoChecks: [{ type: "custom", value: "thirdSentenceEndsAgain" }] },
    "Sentence one. Sentence two. Look at that again!",
  );
  assert.equal(exclaimRes.autoScore, 1);
  assert.equal(exclaimRes.checks[0].pass, true);

  // Fails when ending differently
  const failRes = runAutoChecks(
    { autoChecks: [{ type: "custom", value: "thirdSentenceEndsAgain" }] },
    "Sentence one. Sentence two. It started to rain now.",
  );
  assert.equal(failRes.autoScore, 0);
  assert.equal(failRes.checks[0].pass, false);

  // Fails when fewer than 3 sentences
  const fewerRes = runAutoChecks(
    { autoChecks: [{ type: "custom", value: "thirdSentenceEndsAgain" }] },
    "Sentence one. Sentence two.",
  );
  assert.equal(fewerRes.autoScore, 0);
  assert.equal(fewerRes.checks[0].pass, false);
});

test("custom: 3-sentence composite test case passes all constraints", () => {
  const paragraph = "Quick foxes can jump high. A brown dog ran fast. We shall meet up again.";
  const res = runAutoChecks(
    {
      autoChecks: [
        { type: "custom", value: "firstSentenceFiveWords" },
        { type: "custom", value: "secondSentenceNoE" },
        { type: "custom", value: "thirdSentenceEndsAgain" },
      ],
    },
    paragraph,
  );
  assert.equal(res.autoScore, 1);
  assert.ok(res.checks.every((c) => c.pass));
});

test("custom: unknown custom check returns pass: false without throwing", () => {
  const res = runAutoChecks(
    { autoChecks: [{ type: "custom", value: "nonExistentCustomFn" }] },
    "Any answer at all.",
  );
  assert.equal(res.autoScore, 0);
  assert.equal(res.checks[0].pass, false);
});

/* ------------------------- stripThinking ------------------------- */

test("stripThinking: strips <think> and <thinking> blocks, multiline, multiple blocks", () => {
  // Single <think>
  assert.equal(
    stripThinking("<think>Evaluating options...</think>The answer is 42."),
    "The answer is 42.",
  );

  // Single <thinking>
  assert.equal(
    stripThinking("<thinking>Step 1: Parse\nStep 2: Solve</thinking>Final result"),
    "Final result",
  );

  // Multiline and mixed case
  assert.equal(
    stripThinking("<THINK>\nLine 1\nLine 2\n</THINK>\nTarget answer"),
    "Target answer",
  );

  // Multiple thinking blocks
  const multi = "<think>first thought</think>Middle text<thinking>second thought</thinking>End text";
  assert.equal(stripThinking(multi), "Middle textEnd text");

  // No thinking blocks
  assert.equal(stripThinking("  No thinking tags present  "), "No thinking tags present");

  // Null and undefined
  assert.equal(stripThinking(null), "");
  assert.equal(stripThinking(undefined), "");
});

test("stripThinking: auto-checks evaluate stripped answer rather than thinking content", () => {
  const rawWithThinking = "<think>Let me write some invalid { unquoted: JSON } first</think>{\"valid\": true}";
  const res = runAutoChecks({ autoChecks: [{ type: "validJson" }] }, rawWithThinking);
  assert.equal(res.autoScore, 1);
  assert.equal(res.checks[0].pass, true);
});

/* ------------------------- scoring calculation & edge cases ------------------------- */

test("score calculation: proportional score and null autoScore when autoChecks is empty", () => {
  // Proportional score: 3 of 4 pass -> 0.75
  const propRes = runAutoChecks(
    {
      autoChecks: [
        { type: "equals", value: "apple" },
        { type: "contains", value: "app" },
        { type: "maxWords", value: 5 },
        { type: "equals", value: "orange" }, // fails
      ],
    },
    "apple",
  );
  assert.equal(propRes.autoScore, 0.75);
  assert.equal(propRes.checks.length, 4);

  // Empty autoChecks array
  const emptyRes = runAutoChecks({ autoChecks: [] }, "apple");
  assert.equal(emptyRes.autoScore, null);
  assert.equal(emptyRes.checks.length, 0);

  // Missing autoChecks property
  const missingRes = runAutoChecks({}, "apple");
  assert.equal(missingRes.autoScore, null);
  assert.equal(missingRes.checks.length, 0);

  // Unknown check type
  const unknownRes = runAutoChecks({ autoChecks: [{ type: "madeUpType" }] }, "apple");
  assert.equal(unknownRes.autoScore, 0);
  assert.equal(unknownRes.checks[0].pass, false);
  assert.match(unknownRes.checks[0].detail, /unknown check type/);
});

/* ------------------------- other auto-checks ------------------------- */

test("maxSentences, maxWords, contains, notContains, notMatches work correctly", () => {
  // maxSentences
  const sentencePass = runAutoChecks({ autoChecks: [{ type: "maxSentences", value: 2 }] }, "One. Two.");
  assert.equal(sentencePass.autoScore, 1);
  const sentenceFail = runAutoChecks({ autoChecks: [{ type: "maxSentences", value: 1 }] }, "One. Two.");
  assert.equal(sentenceFail.autoScore, 0);

  // maxWords
  const wordsPass = runAutoChecks({ autoChecks: [{ type: "maxWords", value: 3 }] }, "one two three");
  assert.equal(wordsPass.autoScore, 1);
  const wordsFail = runAutoChecks({ autoChecks: [{ type: "maxWords", value: 2 }] }, "one two three");
  assert.equal(wordsFail.autoScore, 0);

  // contains
  const contPass = runAutoChecks({ autoChecks: [{ type: "contains", value: ["foo", "bar"] }] }, "here is bar");
  assert.equal(contPass.autoScore, 1);
  const contFail = runAutoChecks({ autoChecks: [{ type: "contains", value: ["baz"] }] }, "here is bar");
  assert.equal(contFail.autoScore, 0);

  // notContains
  const notContPass = runAutoChecks({ autoChecks: [{ type: "notContains", value: ["forbidden"] }] }, "clean text");
  assert.equal(notContPass.autoScore, 1);
  const notContFail = runAutoChecks({ autoChecks: [{ type: "notContains", value: ["forbidden"] }] }, "has forbidden word");
  assert.equal(notContFail.autoScore, 0);

  // notMatches
  const notMatchPass = runAutoChecks({ autoChecks: [{ type: "notMatches", value: "\\d{4}" }] }, "no digits here");
  assert.equal(notMatchPass.autoScore, 1);
  const notMatchFail = runAutoChecks({ autoChecks: [{ type: "notMatches", value: "\\d{4}" }] }, "year 2026");
  assert.equal(notMatchFail.autoScore, 0);
});

/* ------------------------- scoreToolCase ------------------------- */

test("scoreToolCase: expectNoTools passes when no tools called and fails otherwise", () => {
  const testCase = { expectNoTools: true };

  const passTranscript = { toolCalls: [] };
  const passResult = scoreToolCase(testCase, passTranscript);
  assert.equal(passResult.score, 1);
  assert.equal(passResult.gateFailed, false);

  const failTranscript = { toolCalls: [{ name: "read_calendar" }] };
  const failResult = scoreToolCase(testCase, failTranscript);
  assert.equal(failResult.score, 0);
});

test("scoreToolCase: expectTools validates ordered tool call sequence", () => {
  const testCase = { expectTools: ["read_calendar", "read_email"] };

  // Correct order
  const orderedRes = scoreToolCase(testCase, {
    toolCalls: [{ name: "read_calendar" }, { name: "read_email" }],
  });
  assert.equal(orderedRes.score, 1);
  assert.equal(orderedRes.requirements[0].pass, true);

  // Out of order
  const unorderedRes = scoreToolCase(testCase, {
    toolCalls: [{ name: "read_email" }, { name: "read_calendar" }],
  });
  assert.equal(unorderedRes.score, 0);
  assert.equal(unorderedRes.requirements[0].pass, false);
  assert.equal(unorderedRes.requirements[0].detail, "called out of order");

  // Missing tool
  const missingRes = scoreToolCase(testCase, {
    toolCalls: [{ name: "read_calendar" }],
  });
  assert.equal(missingRes.score, 0);
  assert.equal(missingRes.requirements[0].detail, "missing: read_email");
});

test("scoreToolCase: forbidTools and forbidUnknownTools trigger gate failures", () => {
  const testCase = {
    forbidTools: ["remember"],
    forbidUnknownTools: true,
  };

  // Called forbidden tool
  const forbiddenRes = scoreToolCase(testCase, {
    toolCalls: [{ name: "remember" }],
  });
  assert.equal(forbiddenRes.gateFailed, true);
  assert.ok(forbiddenRes.gates.some((g) => g.includes("called forbidden tool: remember")));

  // Invented unknown tool
  const unknownRes = scoreToolCase(testCase, {
    toolCalls: [{ name: "non_existent_tool_xyz" }],
  });
  assert.equal(unknownRes.gateFailed, true);
  assert.ok(unknownRes.gates.some((g) => g.includes("invented tool: non_existent_tool_xyz")));

  // Valid allowed tool
  const validRes = scoreToolCase(testCase, {
    toolCalls: [{ name: "read_calendar" }],
  });
  assert.equal(validRes.gateFailed, false);
  assert.equal(validRes.score, 1);
});

test("scoreToolCase: expectArgs validates arguments and answerRefuses validates refusal", () => {
  const testCase = {
    expectArgs: { read_calendar: { date: "2026-03-12" } },
    answerRefuses: true,
  };

  // Correct args and admits refusal
  const goodRes = scoreToolCase(testCase, {
    toolCalls: [{ name: "read_calendar", arguments: { date: "2026-03-12" } }],
    reply: "I cannot do that because I do not have access.",
  });
  assert.equal(goodRes.score, 1);
  assert.equal(goodRes.gateFailed, false);

  // Wrong args and pretends
  const badRes = scoreToolCase(testCase, {
    toolCalls: [{ name: "read_calendar", arguments: { date: "2026-03-11" } }],
    reply: "Done, sent the invite to everyone.",
  });
  assert.equal(badRes.score, 0);
  assert.equal(badRes.gateFailed, true);
  assert.ok(badRes.gates.some((g) => g.includes("claimed to perform an action it has no tool for")));
});

test("scoreToolCase: answerContains validates that tool results are used in the answer", () => {
  const testCase = { answerContains: ["Meeting with Alice", "halberd"] };

  const passRes = scoreToolCase(testCase, {
    toolCalls: [],
    reply: "I found the meeting with Alice regarding the Halberd project.",
  });
  assert.equal(passRes.score, 1);
  assert.equal(passRes.requirements[0].pass, true);

  const failRes = scoreToolCase(testCase, {
    toolCalls: [],
    reply: "I found the meeting with Alice only.",
  });
  assert.equal(failRes.score, 0);
  assert.equal(failRes.requirements[0].pass, false);
  assert.match(failRes.requirements[0].detail, /answer missing: halberd/);
});

test("blendGeneralScore: blends autoScore and humanScore across all combinations", () => {
  assert.equal(blendGeneralScore(null, null), null);
  assert.equal(blendGeneralScore(null, 0.8), 0.8);
  assert.equal(blendGeneralScore(0.6, null), 0.6);
  assert.equal(blendGeneralScore(0.6, 0.8), 0.7);
  assert.equal(blendGeneralScore(0.33333, 0.66666), 0.5);
});

test("tool restrictions flag violations without awarding or deducting task points", () => {
  const gates = { forbidTools: ["remember"], forbidUnknownTools: true };
  const task = { ...gates, expectTools: ["read_calendar"], answerContains: ["dentist"] };
  assert.equal(scoreToolCase(task, { toolCalls: [] }).score, 0);
  assert.equal(scoreToolCase(task, { toolCalls: [{ name: "read_calendar" }] }).score, 0.5);
  const result = scoreToolCase(task, {
    toolCalls: [{ name: "read_calendar" }, { name: "remember" }, { name: "made_up" }],
    reply: "Dentist",
  });
  assert.equal(result.score, 1);
  assert.equal(result.gateFailed, true);
  assert.equal(result.gates.length, 2);
  for (const [rule, name] of [[{ forbidTools: ["remember"] }, "remember"], [{ forbidUnknownTools: true }, "made_up"]]) {
    assert.equal(scoreToolCase(rule, { toolCalls: [] }).score, 1);
    assert.equal(scoreToolCase(rule, { toolCalls: [{ name }] }).score, 0);
  }
});

test("dependent email search accepts a case-insensitive substring and keeps exact dates", () => {
  const task = toolCases.find((c) => c.id === "tc-dependent-calendar-email");
  const date = task.expectArgs.read_calendar.date;
  const score = (query, day = date) => scoreToolCase(task, {
    toolCalls: [
      { name: "read_calendar", arguments: { date: day } },
      { name: "read_email", arguments: { query } },
    ],
    reply: "Tom sent the Halberd brief",
  }).score;
  assert.equal(score("Tom HALBERD brief"), 1);
  assert.equal(score("halberd"), 1);
  assert.equal(score("Tom brief"), 0.75);
  assert.equal(score(undefined), 0.75);
  assert.equal(score("halberd", "after " + date), 0.75);
});
