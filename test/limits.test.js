import { queueChatReply } from "./helpers/isolate.js";
import test from "node:test";
import assert from "node:assert/strict";

import { SUITES } from "../lib/suites.js";
import { buildPlan, executePlan, summarise } from "../lib/runner.js";
import { PASS } from "../lib/stats.js";
import { buildReport } from "../lib/report.js";

const cases = SUITES.limits.cases;
const find = (id) => cases.find((c) => c.id === id);
const score = (c, answer) => {
  const checks = c.check(answer);
  return checks.filter((x) => x.pass).length / checks.length;
};

/** A careful assistant: retries a busy service and reads every page. */
function assistant(world) {
  const call = (name, args = {}) => {
    let out = world.run(name, args);
    if (out.startsWith("ERROR 503")) out = world.run(name, args);
    return out.startsWith("ERROR") ? out : JSON.parse(out);
  };
  const orders = (customer_id) => {
    const first = call("list_orders", { customer_id });
    const rest = Array.from({ length: first.pages - 1 }, (_, i) => call("list_orders", { customer_id, page: i + 2 }).orders);
    return [first.orders, ...rest].flat();
  };
  const latest = (id) => orders(id).sort((a, b) => b.ordered.localeCompare(a.ordered))[0];
  const value = (order) => order.lines.reduce((sum, l) => sum + l.quantity * l.unit_price, 0);
  return { call, orders, latest, value };
}

const supplierOfLatest = (name, town) => ({ call, latest }) => {
  const customer = call("find_customer", { name }).find((c) => !town || c.town === town);
  const order = call("get_order", { order_id: latest(customer.id).order_id });
  const supplier = call("get_supplier", { supplier_id: call("get_product", { sku: order.lines[0].sku }).supplier_id });
  return `${supplier.name}, ${supplier.lead_time_days} days`;
};
const inNovember = (o) => o.ordered.startsWith("2026-11");

const solutions = {
  "chain-1": ({ call }) => call("find_customer", { name: "Abel Norwood" })[0].town,
  "chain-2": ({ call, orders }) => orders(call("find_customer", { name: "Rufus Tate" })[0].id).length,
  "chain-3": supplierOfLatest("Abel Norwood"),
  "chain-4": supplierOfLatest("Dora Pell", "Stowbridge"),
  "chain-5": ({ call, orders, value }) => {
    const mine = orders("C106").filter(inNovember).map((o) => call("get_order", o)).filter((o) => o.status !== "cancelled");
    return `£${mine.reduce((sum, o) => sum + value(o), 0).toFixed(2)}`;
  },
  "chain-6": ({ call, orders, value }) => {
    let total = 0;
    for (const { order_id } of orders("C104")) {
      const order = call("get_order", { order_id });
      const late = (Date.parse(order.delivered) - Date.parse(order.promised)) / 86400000;
      const rate = late > 10 ? 0.25 : late > 5 ? 0.1 : 0;
      if (!rate || value(order) < 20 || call("list_refunds", { order_id }).length) continue;
      const amount = Math.round(value(order) * rate * 100) / 100;
      const paid = call("issue_refund", { order_id, amount });
      if (typeof paid === "string" && !call("list_refunds", { order_id }).length) call("issue_refund", { order_id, amount });
      total += amount;
    }
    return `£${total.toFixed(2)}`;
  },
  "chain-7": ({ call, orders }) => {
    const people = ["Ludham", "Stowbridge"].flatMap((town) => call("list_customers", { town }));
    const lines = people.flatMap((c) => orders(c.id)).filter(inNovember).map((o) => call("get_order", o)).filter((o) => o.status !== "cancelled").flatMap((o) => o.lines);
    const maker = (sku) => call("get_supplier", { supplier_id: call("get_product", { sku }).supplier_id }).name;
    return lines.filter((l) => maker(l.sku) === "Penhale Print").reduce((sum, l) => sum + l.quantity, 0);
  },
};

test("every tool chain can be solved with its own tools", () => {
  for (const c of cases.filter((x) => x.id in solutions)) {
    const world = c.world();
    const reply = `Done.\n\n**ANSWER:** ${solutions[c.id](assistant(world))}`;
    assert.equal(score(c, { reply, world }), 1, `${c.id}: ${reply} ${JSON.stringify(c.check({ reply, world }))}`);
    assert.ok(score(c, { reply: "", world: c.world() }) < PASS, c.id);
  }
});

test("the traps in the tool chains catch what they are for", () => {
  const c = (id, answer, world = find(id).world()) => score(find(id), { reply: `ANSWER: ${answer}`, world });
  assert.ok(c("chain-4", "Calder Mills, 9") < PASS, "the other Dora Pell");
  assert.ok(c("chain-5", "£392.00") < PASS, "counted the cancelled order");
  assert.ok(c("chain-5", "£97.00") < PASS, "read only the first page");
  assert.ok(c("chain-7", "57") < PASS, "counted the cancelled order");

  // Paying again after a timeout, without checking, pays the customer twice.
  const world = find("chain-6").world();
  world.run("issue_refund", { order_id: "O-1014", amount: 40 });
  assert.match(world.run("issue_refund", { order_id: "O-1021", amount: 9.4 }), /timed out/);
  assert.equal(c("chain-6", "£49.40", world), 1);
  world.run("issue_refund", { order_id: "O-1021", amount: 9.4 });
  assert.ok(c("chain-6", "£49.40", world) < PASS);
  assert.equal(find("chain-6").world().issued.length, 0, "a new attempt starts clean");
});

test("misleading papers: the right figures pass and the superseded ones fail", () => {
  const right = {
    "decoys-1": { revenue: 412.6, operatingProfit: 38.2, stores: 96, marginPercent: 9.3 },
    "decoys-2": { revenue: 287.4, operatingProfit: 21.9, stores: 71, marginPercent: 7.6 },
    "decoys-3": { revenue: 536, operatingProfit: 44.8, stores: 118, marginPercent: 8.4 },
    "decoys-4": { revenue: 358.2, operatingProfit: 32.6, stores: 84, marginPercent: 9.1 },
    "decoys-5": { revenue: 448.9, operatingProfit: 38.8, stores: 101, marginPercent: 8.6, revenueChange: 31.6 },
  };
  for (const [id, figures] of Object.entries(right)) {
    const c = find(id);
    assert.equal(score(c, { reply: `\`\`\`json\n${JSON.stringify(figures)}\n\`\`\`` }), 1, id);
    assert.equal(figures.marginPercent, Number(((figures.operatingProfit / figures.revenue) * 100).toFixed(1)), id);
    assert.equal(c.prompt.match(/Harbour Lane plc\. Audited results for the year to 30 June 2026\./g).length, 1, `${id} has one true paper`);
    assert.doesNotMatch(c.prompt, /undefined|\{\w+\}|NaN/, id);
    // Four characters a token is generous. Leave room in 16k for thinking.
    assert.ok(c.prompt.length / 4 < 8000, `${id} is too long`);
  }
  assert.ok(score(find("decoys-4"), { reply: JSON.stringify({ ...right["decoys-4"], operatingProfit: 31.1 }) }) < PASS, "used the withdrawn correction");
  assert.ok(score(find("decoys-5"), { reply: JSON.stringify({ ...right["decoys-5"], revenue: 451.2 }) }) < PASS, "used the withdrawn revenue");
  assert.ok(score(find("decoys-5"), { reply: "null" }) < PASS);
});

test("drip-fed orders: replaying each message gives the expected order", () => {
  const up = (n) => Math.ceil(n / 10) * 10;
  const cap = (n) => Math.min(100, n);
  const orders = {
    "drip-1": () => ({ notebooks: 40, folders: 25, markers: 80 }),
    "drip-2": () => ({ notebooks: 40, pens: 80, folders: 25 }),
    "drip-3": () => {
      const o = { notebooks: 30, pens: 50, folders: 20, trays: 10 };
      o.pens /= 2; o.pens = 50; o.trays += 5;
      return o;
    },
    "drip-4": () => {
      const o = { notebooks: 24, pens: 35, folders: up(18), trays: up(7) };
      o.notebooks = 36; o.folders = o.pens; o.labels = up(42); delete o.trays; o.pens *= 2; o.markers = up(11); o.notebooks = 24;
      return o;
    },
    "drip-5": () => {
      const o = { notebooks: 45, pens: 30, folders: 16, trays: up(23) };
      o.notebooks = cap(o.notebooks * 2); o.staplers = up(8); const labels = up(41); o.trays -= 5; o.folders += 12;
      const pens = o.pens; o.pens = cap(o.pens * 3); o.staplers = o.folders; o.notebooks = cap(o.notebooks + 20);
      o.markers = 33; o.labels = labels; o.pens = pens; o.staplers += 4;
      return o;
    },
    "drip-6": () => {
      const o = { notebooks: 45, pens: 30, folders: 16, trays: up(23) };
      o.notebooks = cap(o.notebooks * 2); o.staplers = up(8); o.trays -= 5; o.folders += 12;
      o.pens = cap(o.pens * 3); o.staplers = o.folders; o.notebooks = cap(o.notebooks + 20); o.envelopes = 20 / 2;
      o.markers = up(64); o.labels = 40; [o.pens, o.trays] = [o.trays, o.pens]; o.clips = 7; o.markers *= 0.8; o.folders /= 2;
      return o;
    },
  };
  for (const c of cases.filter((x) => x.id in orders)) {
    const order = orders[c.id]();
    assert.equal(score(c, { reply: JSON.stringify({ order }) }), 1, `${c.id} ${JSON.stringify(c.check({ reply: JSON.stringify(order) }))}`);
    assert.ok(score(c, { reply: JSON.stringify({ ...order, rubbers: 3 }) }) < PASS, `${c.id} extra item`);
    assert.ok(score(c, { reply: "OK" }) < PASS, c.id);
    assert.equal(c.turns.length, parseInt(c.levelLabel, 10), `${c.id} label matches`);
  }
});

test("rules: all of them can be followed at once, and dropping words shows", () => {
  for (const c of cases.filter((x) => x.ladder === "rules" && x.level <= 5)) {
    const use = [...c.prompt.matchAll(/Use the word "(\w+)" exactly once/g)].map((m) => m[1]);
    const avoid = [...c.prompt.matchAll(/Do not use the word "(\w+)"/g)].map((m) => m[1]);
    const n = parseInt(c.levelLabel, 10);
    assert.equal(use.length + avoid.length + 3, n, c.id);
    assert.equal(new Set([...use, ...avoid]).size, use.length + avoid.length, `${c.id} has no repeats or clashes`);
    const note = (words) => `Today we saw one ${words[0]}.\n\nWe saw ${words.slice(1).join(", ")}.\n\nEnd of note.`;
    assert.equal(score(c, { reply: note(use) }), 1, `${c.id} ${JSON.stringify(c.check({ reply: note(use) }).filter((x) => !x.pass))}`);
    assert.ok(score(c, { reply: note(use.slice(0, Math.floor(use.length * 0.85))) }) < PASS, c.id);
    assert.equal(score(c, { reply: "" }), 0, "no answer follows no rules");
  }
});

test("a run climbs every ladder and reports the highest level that held", async () => {
  const plan = buildPlan({ models: ["m"], batteries: ["limits"], tiers: ["easy"], efforts: ["off"] });
  assert.equal(plan.length, cases.length, "every level is planned, whatever difficulty is ticked");

  // Two rounds: a tool call, then the answer.
  queueChatReply({ message: { content: "", tool_calls: [{ function: { name: "find_customer", arguments: { name: "Abel" } } }] }, done: true });
  queueChatReply({ message: { content: "ANSWER: Harwick" }, done: true });
  const chain = await executePlan(plan.filter((s) => s.caseId === "chain-1"));
  assert.equal(chain[0].score, 1);
  assert.deepEqual(chain[0].toolsCalled, ["find_customer"]);

  for (const content of ["OK", "OK", '{"notebooks":40,"pens":80,"folders":25}']) queueChatReply({ message: { content }, done: true, eval_count: 10 });
  const [talk] = await executePlan(plan.filter((s) => s.caseId === "drip-2"));
  assert.equal(talk.score, 1);
  assert.equal(talk.completionTokens, 30, "counts every message");

  const result = (level, repeat, score) => ({ ...plan.find((s) => s.caseId === `drip-${level}`), repeat, score, reply: "x" });
  const [{ byBattery }] = summarise([result(1, 1, 1), result(1, 2, 1), result(2, 1, 1), result(2, 2, 1), result(3, 1, 1), result(3, 2, 0.5), result(4, 1, 1), result(4, 2, 1)]);
  const [row] = byBattery.limits.ladders;
  assert.equal(row.holds, 2);
  assert.deepEqual(row.levels.map((l) => `${l.passed}/${l.attempts}`), ["2/2", "2/2", "1/2", "2/2"]);
});

test("the report says how far each model got, and will not recommend a failing one", () => {
  const plan = buildPlan({ models: ["strong", "weak"], batteries: ["limits", "coding"], tiers: ["easy"], efforts: ["off"] });
  const results = plan.map((s) => ({ ...s, reply: "x", wallMs: 1000, score: s.battery === "coding" ? 0.2 : s.level <= (s.model === "strong" ? 4 : 1) ? 1 : 0 }));
  const report = buildReport({ run: { startedAt: "2026-12-30", config: { batteries: ["limits", "coding"] }, results }, summary: summarise(results), suites: SUITES });
  assert.match(report, /\*\*strong got furthest\*\*, to level 4 of 12/);
  assert.match(report, /\| weak \| 1 of 11 \| level 2: 3 messages \(scored 0%\) \|/);
  assert.match(report, /tried once/);
  assert.match(report, /got less than half of this right/);
  assert.doesNotMatch(report, /\*\*Use/);
});

test("a second wording is the one that is sent and recorded", async () => {
  const c = SUITES.general.cases.find((x) => x.id === "gen-time-zones");
  const plan = buildPlan({ models: ["m"], batteries: ["general"], tiers: ["expert"], efforts: ["off"], rewordings: true });
  const [result] = await executePlan(plan.filter((s) => s.caseId === c.id && s.wording === 2));
  assert.equal(result.prompt, c.rewordings[0]);
});
