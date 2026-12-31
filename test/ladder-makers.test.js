/**
 * Every generated level is solved here a second way, from nothing but what the
 * model is given. That shows each one can be passed and has one right answer.
 */
import { queueChatReply } from "./helpers/isolate.js";
import test from "node:test";
import assert from "node:assert/strict";

import { SUITES } from "../lib/suites.js";
import { TRIES, random } from "../lib/ladder-makers.js";
import { buildPlan, executePlan, summarise } from "../lib/runner.js";

const cases = SUITES.limits.cases;
const upper = (ladder, from = 1) => cases.filter((c) => c.ladder === ladder && c.level >= from);
const score = (c, answer) => {
  const checks = c.check(answer);
  return checks.filter((x) => x.pass).length / checks.length;
};
const failures = (c, answer) => JSON.stringify(c.check(answer).filter((x) => !x.pass).slice(0, 5));

test("refund days can be worked out from the tools and the policy alone", () => {
  for (const c of upper("chain", 8)) {
    const world = c.world();
    const call = (name, args) => {
      let out = world.run(name, args);
      if (out.startsWith("ERROR 503")) out = world.run(name, args);
      return /^[[{]/.test(out) ? JSON.parse(out) : out;
    };
    const policy = call("get_policy", { topic: "late delivery" });
    const notices = /amended/.test(policy) ? call("get_policy", { topic: "notices" }) : "";
    let total = 0;
    for (const customer of call("list_customers", { town: "Saltmere" })) {
      const first = call("list_orders", { customer_id: customer.id });
      const ids = [first, ...Array.from({ length: first.pages - 1 }, (_, i) => call("list_orders", { customer_id: customer.id, page: i + 2 }))].flatMap((p) => p.orders);
      let today = 0;
      for (const { order_id } of ids.sort((a, b) => a.ordered.localeCompare(b.ordered))) {
        const order = call("get_order", { order_id });
        if (order.status === "cancelled" || call("list_refunds", { order_id }).length) continue;
        let late = (new Date(order.delivered) - new Date(order.promised)) / 86400000;
        if (/Desk trays/.test(policy) && order.lines.some((l) => l.sku === "P-32")) late -= 4;
        const covered = order.lines.filter((l) => !(/Fountain pens/.test(policy) && l.sku === "P-22"));
        const value = covered.reduce((sum, l) => sum + l.quantity * l.unit_price, 0);
        const start = /more than 3 days/.test(notices) && order.ordered >= "2026-11-01" ? 3 : 5;
        const share = (late > 10 ? 0.25 : late > start ? 0.1 : 0) * (customer.account === "trade" ? 0.5 : 1);
        const amount = Math.round(value * share * 100) / 100;
        if (!amount || value < 20) continue;
        if (/£60/.test(policy) && today + amount > 60.001) break;
        const paid = call("issue_refund", { order_id, amount });
        if (typeof paid === "string" && !call("list_refunds", { order_id }).length) assert.fail("a timed-out refund was not recorded");
        today += amount;
      }
      total += today;
    }
    const answer = { reply: `ANSWER: £${total.toFixed(2)}`, world };
    assert.equal(score(c, answer), 1, `${c.id} ${failures(c, answer)}`);
    assert.ok(world.issued.length >= 3, `${c.id} has work to do`);
    assert.ok(score(c, { ...answer, world: c.world() }) < 1, "a right total with nothing paid fails");
  }
});

test("long orders: replaying the messages gives the expected order", () => {
  for (const c of upper("drip", 7)) {
    const order = {};
    const gone = {};
    const after = [];
    const cap = (n) => Math.min(200, n);
    const rules = [
      [/^Add (\d+) (\w+)\.$/, (n, x) => { order[x] = Math.ceil(n / 10) * 10; }],
      [/^Put (\d+) more on the (\w+)\.$/, (n, x) => { order[x] = cap(order[x] + Number(n)); }],
      [/^Take (\d+) off the (\w+)\.$/, (n, x) => { order[x] -= n; }],
      [/^Make the (\w+) the same number as the (\w+)\.$/, (x, y) => { order[x] = order[y]; }],
      [/^Swap the quantities of the (\w+) and the (\w+)\.$/, (x, y) => { [order[x], order[y]] = [order[y], order[x]]; }],
      [/^Double the (\w+)\.$/, (x) => { order[x] = cap(order[x] * 2); }],
      [/^Halve the (\w+)\.$/, (x) => { order[x] /= 2; }],
      [/^Cancel the (\w+)\.$/, (x) => { gone[x] = order[x]; delete order[x]; }],
      [/^Bring back the (\w+)\.$/, (x) => { order[x] = gone[x] / 2; }],
      [/^Take (\d+) off whichever there are more of, the (\w+) or the (\w+)\.$/, (n, x, y) => { order[order[x] > order[y] ? x : y] -= n; }],
      [/^Put the (\w+) back to the number there were at the end of message (\d+)\.$/, (x, m) => { order[x] = after[m - 1][x]; }],
    ];
    for (const [, n, x] of c.turns[0].match(/Start with (.*?)\. Three/)[1].matchAll(/()(\d+) (\w+)/g).map((m) => [m[0], m[2], m[3]])) order[x] = Number(n);
    after.push({ ...order });
    for (const turn of c.turns.slice(1, -1)) {
      for (const said of turn.replace(/^Message \d+\. /, "").match(/[^.]+\./g).map((s) => s.trim())) {
        const rule = rules.find(([pattern]) => pattern.test(said));
        assert.ok(rule, `${c.id}: no reading for "${said}"`);
        rule[1](...said.match(rule[0]).slice(1));
        assert.ok(Object.values(order).every((n) => Number.isInteger(n) && n > 0), `${c.id}: "${said}" gives ${JSON.stringify(order)}`);
      }
      after.push({ ...order });
    }
    assert.equal(score(c, { reply: JSON.stringify(order) }), 1, `${c.id} ${failures(c, { reply: JSON.stringify(order) })}`);
  }
});

test("corrected papers: applying them in date order gives the figures wanted", () => {
  const names = { revenue: "revenue", operatingProfit: "operating profit", stores: "number of stores" };
  for (const c of upper("decoys", 6)) {
    assert.doesNotMatch(c.prompt, /undefined|NaN|\{\d+\}/, c.id);
    const papers = [...c.prompt.matchAll(/^\[Paper (\d+)\] (\d+ \w+ \d{4})\. (.*? (?:plc|Ltd))\. (.*)$/gm)].map(([, n, on, company, text]) => ({ n, on: Date.parse(`${on} UTC`), company, text }));
    papers.sort((a, b) => a.on - b.on);
    const answer = {};
    for (const main of papers.filter((p) => p.text.startsWith("Audited results") && c.prompt.split("Reply with JSON")[0].includes(p.company))) {
      const read = main.text.match(/Revenue £([\d.]+)m, operating profit £([\d.]+)m, (\d+) stores/).slice(1).map(Number);
      answer[main.company] = Object.fromEntries(Object.entries(names).map(([key, name], i) => {
        const steps = [{ n: main.n, value: read[i] }];
        const taken = {};
        const by = {};
        for (const { n, text } of papers.filter((p) => p.company === main.company && p.text.includes(name) && !/30 June 2025|Forecast|Press|Audited/.test(p.text))) {
          const now = steps.at(-1);
          const m = text.match(/should read £?([\d.]+?)m?\.$/) ?? text.match(/(higher|lower) by £?([\d.]+?)m?\.$/);
          const [first, second] = [...text.matchAll(/Paper (\d+)/g)].map((x) => x[1]);
          if (/issued in error/.test(text)) {
            assert.equal(now.n, first, "only the paper in force is withdrawn");
            by[n] = steps.pop();
          } else if (/itself a mistake/.test(text)) {
            assert.equal(by[first].n, second);
            steps.push(by[first]);
          } else steps.push({ n, value: m.length === 2 ? Number(m[1]) : now.value + (m[1] === "higher" ? 1 : -1) * m[2] });
          assert.ok(steps.at(-1).value > 0, `${c.id}: a figure went below zero`);
          assert.equal(taken[n], undefined);
        }
        return [key, Number(steps.at(-1).value.toFixed(1))];
      }));
    }
    assert.equal(score(c, { reply: JSON.stringify(answer) }), 1, `${c.id} ${failures(c, { reply: JSON.stringify(answer) })}`);
    assert.equal(score(c, { reply: "none" }), 0);
  }
});

test("rules about places can all be met at once", () => {
  for (const c of upper("rules", 6)) {
    const words = [...c.prompt.matchAll(/Use the word "(\w+)" exactly once/g)].map((m) => m[1]);
    const place = Object.fromEntries([...c.prompt.matchAll(/Put the word "(\w+)" in paragraph (\d+)/g)].map((m) => [m[1], Number(m[2])]));
    const before = [...c.prompt.matchAll(/The word "(\w+)" comes somewhere before the word "(\w+)"/g)].map((m) => [m[1], m[2]]);
    const paragraphs = Number(c.prompt.match(/exactly (\d+) paragraphs/)[1]);
    const done = {};
    const text = Array.from({ length: paragraphs }, () => []);
    while (Object.keys(done).length < words.length) {
      const ready = words.filter((w) => !done[w] && before.every(([a, b]) => b !== w || done[a]));
      assert.ok(ready.length, `${c.id} goes round in a circle`);
      for (const w of ready) {
        done[w] = place[w] ?? Math.max(1, ...before.filter(([, b]) => b === w).map(([a]) => done[a]));
        text[done[w] - 1].push(w);
      }
    }
    const reply = `Today we begin. ${text.map((list) => `We saw ${list.join(", ")}.`).join("\n\n")} End of note.`;
    assert.equal(score(c, { reply }), 1, `${c.id} ${failures(c, { reply })}`);
    assert.ok(score(c, { reply: reply.split("\n\n").reverse().join("\n\n") }) < c.passAt, "the wrong order shows");
    assert.equal(score(c, { reply: "" }), 0);
  }
});

test("each hidden rule can be worked out within the tests allowed", () => {
  // Every kind of part is a yes/no or a number for a setting, so enough tests
  // make a set of linear equations with one answer for every other setting.
  const features = (x) => [1, ...x.flatMap((v) => [...Array.from({ length: 9 }, (_, t) => (v > t ? 1 : 0)), v % 2 ? 0 : 1]),
    ...x.flatMap((v, i) => x.slice(i + 1).flatMap((w) => [v === w ? 1 : 0, Math.min(v, w)]))];
  for (const c of upper("lab")) {
    const locked = [...c.prompt.matchAll(/^\d+\. (A=.*)$/gm)].map((m) => [...m[1].matchAll(/=(\d)/g)].map((d) => Number(d[1])));
    const world = c.world();
    const next = random(c.level);
    const rows = [];
    /** Take out of a row everything the rows so far already explain. */
    const reduce = (row) => {
      const out = [...row];
      for (const { pivot, row: r } of rows) if (Math.abs(out[pivot]) > 1e-9) { const k = out[pivot]; for (let i = 0; i < out.length; i += 1) out[i] -= k * r[i]; }
      return out;
    };
    let used = 0;
    for (let tries = 0; tries < 6000; tries += 1) {
      const x = locked[0].map(() => Math.floor(next() * 10));
      if (locked.some((l) => String(l) === String(x))) continue;
      const plain = reduce([...features(x), 0]);
      if (plain.slice(0, -1).every((v) => Math.abs(v) < 1e-7)) continue; // nothing to learn
      const shown = Number(world.run("run_machine", { settings: [x] }).match(/\]: (-?\d+)/)[1]);
      used += 1;
      const row = reduce([...features(x), shown]);
      const pivot = row.slice(0, -1).reduce((best, v, i) => (Math.abs(v) > Math.abs(row[best]) ? i : best), 0);
      rows.push({ pivot, row: row.map((v) => v / row[pivot]) });
    }
    assert.ok(used <= TRIES, `${c.id} needed ${used} tests`);
    const answers = locked.map((x) => Math.round(-reduce([...features(x), 0]).at(-1)));
    const reply = `ANSWER: ${answers.join(", ")}`;
    assert.equal(score(c, { reply }), 1, `${c.id} ${failures(c, { reply })}`);
    assert.match(c.world().run("run_machine", { settings: [locked[0]] }), /locked/);
    assert.ok(score(c, { reply: "ANSWER: 1, 2, 3" }) < 0.5);
  }
});

test("the machine stops at its limit of tests", () => {
  const world = upper("lab", 4)[0].world();
  const batch = { settings: Array.from({ length: 20 }, () => [0, 0, 0, 0]) };
  for (let i = 0; i < TRIES / 20; i += 1) world.run("run_machine", batch);
  assert.match(world.run("run_machine", { settings: [[0, 0, 0, 0]] }), /only 0 tests left/);
});

test("a climb stops after two missed levels, and the next model still runs", async () => {
  const plan = buildPlan({ models: ["a", "b"], batteries: ["limits"], tiers: ["easy"], efforts: ["off"] }).filter((s) => s.ladder === "rules");
  for (let i = 0; i < 4; i += 1) queueChatReply({ message: { content: "no" }, done: true });
  const seen = [];
  const results = await executePlan(plan, { onProgress: ({ index }) => seen.push(index) });
  assert.deepEqual(results.map((r) => `${r.model}${r.level}`), ["a1", "a2", "b1", "b2"]);
  assert.deepEqual(seen, [1, plan.length / 2, plan.length / 2 + 1, plan.length], "skipped levels count as done");
  const [ladder] = summarise(results)[0].byBattery.limits.ladders;
  assert.equal(ladder.holds, 0);
  assert.equal(ladder.top, plan.length / 2);
});
