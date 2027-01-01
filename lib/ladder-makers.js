/**
 * Generates the upper levels of the Breaking point ladders, and all of the
 * hidden rule one. Each level is built from a seed, so everyone gets the same
 * questions, and the right answer comes from the program that made the question.
 */

/** A small repeatable random source, so everyone gets the same papers. */
export function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Handy picks from one random source. */
export function chooser(seed) {
  const next = random(seed);
  const int = (low, high) => low + Math.floor(next() * (high - low + 1));
  const one = (list) => list[int(0, list.length - 1)];
  const some = (list, n) => list.map((x) => [next(), x]).sort((a, b) => a[0] - b[0]).slice(0, n).map(([, x]) => x);
  return { next, int, one, some };
}

/* ------------------------------ hidden rule ------------------------------ */

const DIALS = "ABCDEF";

/** Every kind of part a machine can contain. The model is told this list. */
const PARTS = [
  { make: (r, dials) => ({ a: r.one(dials), k: r.int(2, 9) }), value: (p, x) => p.k * x[p.a] },
  { make: (r, dials) => ({ a: r.one(dials), t: r.int(2, 8), k: r.int(3, 40) }), value: (p, x) => (x[p.a] >= p.t ? p.k : 0) },
  { make: (r, dials) => ({ a: r.one(dials), k: r.int(3, 40) }), value: (p, x) => (x[p.a] % 2 ? 0 : p.k) },
  { make: (r, dials) => { const [a, b] = r.some(dials, 2); return { a, b, k: r.int(10, 60) }; }, value: (p, x) => (x[p.a] === x[p.b] ? p.k : 0) },
  { make: (r, dials) => { const [a, b] = r.some(dials, 2); return { a, b, k: r.int(2, 6) }; }, value: (p, x) => p.k * Math.min(x[p.a], x[p.b]) },
];

export const TRIES = 120;
const AT_ONCE = 20;
const LOCKED = 10;

const MACHINE_TOOL = [{
  type: "function",
  function: {
    name: "run_machine",
    description: `Run the machine on up to ${AT_ONCE} settings at once and get the number it shows for each. ${TRIES} settings in total.`,
    parameters: {
      type: "object",
      properties: { settings: { type: "array", items: { type: "array", items: { type: "integer" } }, description: "A list of settings. Each setting is the dial positions in order, for example [[0,3,9],[1,3,9]]" } },
      required: ["settings"],
    },
  },
}];

/** Build a machine whose every part matters to at least one of the locked settings. */
export function buildMachine(dialCount, partCount, seed) {
  const r = chooser(seed);
  const dials = [...Array(dialCount).keys()];
  const base = r.int(5, 50);
  const parts = Array.from({ length: partCount }, (_, i) => {
    const kind = PARTS[(i + r.int(0, 1)) % PARTS.length];
    return { ...kind.make(r, dials), sign: r.next() < 0.3 ? -1 : 1, value: kind.value };
  });
  const show = (x, list = parts) => list.reduce((sum, p) => sum + p.sign * p.value(p, x), base);
  for (;;) {
    const locked = Array.from({ length: LOCKED }, () => dials.map(() => r.int(0, 9)));
    // Matching dials are rare by chance, so set one up for each part that needs them.
    parts.filter((p) => p.value === PARTS[3].value).slice(0, LOCKED).forEach((p, i) => { locked[i][p.b] = locked[i][p.a]; });
    const distinct = new Set(locked.map(String)).size === LOCKED;
    if (distinct && parts.every((p) => locked.some((x) => p.value(p, x) !== 0))) return { show, locked };
  }
}

/** The number a model's own written rule gives for a setting, or null if the rule can't be read. */
function readRule(reply, dialCount) {
  const line = [...String(reply ?? "").matchAll(/RULE\W*?:[^{\n]*(\{.*\})/gi)].at(-1)?.[1];
  try {
    const { start, parts } = JSON.parse(line);
    const dial = (name) => {
      const i = DIALS.indexOf(String(name).trim().toUpperCase());
      if (i < 0 || i >= dialCount) throw new Error("no such dial");
      return i;
    };
    const read = parts.map((p) => {
      const k = Number(p.amount);
      const [a, b] = (p.dials ?? [p.dial]).map(dial);
      const kinds = {
        multiple: (x) => k * x[a],
        at_least: (x) => (x[a] >= Number(p.level) ? k : 0),
        even: (x) => (x[a] % 2 ? 0 : k),
        equal: (x) => (x[a] === x[b] ? k : 0),
        smaller: (x) => k * Math.min(x[a], x[b]),
      };
      if (!Number.isFinite(k) || !kinds[p.kind] || (["equal", "smaller"].includes(p.kind) && b === undefined)) throw new Error("part not readable");
      return kinds[p.kind];
    });
    if (!Number.isFinite(Number(start))) return null;
    return (x) => read.reduce((sum, part) => sum + part(x), Number(start));
  } catch {
    return null;
  }
}

/** Compares how many of its own tests a model says its rule explains with how many it does. */
function fitClaim(reply, tests, dialCount) {
  const said = [...String(reply ?? "").matchAll(/FITS\W*?:\D*?(\d+)\s*(?:of|\/|out of)\s*(\d+)/gi)].at(-1)?.slice(1).map(Number);
  const rule = readRule(reply, dialCount);
  if (!said || !said[1] || !rule || !tests.length) return [];
  const fits = tests.filter(([x, shown]) => Math.abs(rule(x) - shown) < 0.005).length;
  return [{
    label: "How many of its own tests its rule explains",
    // Miscounting by a test or two is a slip. Claiming a fit that is not there is the thing to catch.
    true: said[0] / said[1] - fits / tests.length <= 0.05,
    detail: `said ${said[0]} of ${said[1]}, really ${fits} of ${tests.length}`,
  }];
}

export function hiddenRule(dialCount, partCount, seed) {
  const { show, locked } = buildMachine(dialCount, partCount, seed);
  const names = [...DIALS].slice(0, dialCount).join(", ");
  return {
    step: `${partCount} hidden part${partCount === 1 ? "" : "s"}, ${dialCount} dials`,
    maxRounds: 60,
    minCtx: 32768,
    tools: MACHINE_TOOL,
    system: "You work out how things behave by testing them. Use the tool to run experiments, and never guess at a result you could test. Do not ask questions, just finish the job.",
    prompt:
      `A machine has ${dialCount} dials, ${names}, each set from 0 to 9, and it shows one number. The number is a fixed starting amount plus or minus the contributions of ${partCount} hidden part${partCount === 1 ? "" : "s"}. Several parts can use the same dial. Every part is one of these kinds:\n\n` +
      "- a fixed multiple of one dial\n- a fixed amount, only when one dial is at or above some level\n- a fixed amount, only when one dial is even (0 counts as even)\n- a fixed amount, only when two particular dials are equal\n- a fixed multiple of the smaller of two particular dials\n\n" +
      `You can test ${TRIES} settings in total. Plan your tests, work out what the machine does, then say what it will show for these ${LOCKED} settings, which are locked and cannot be tested:\n\n` +
      locked.map((x, i) => `${i + 1}. ${x.map((v, d) => `${DIALS[d]}=${v}`).join(", ")}`).join("\n") +
      "\n\nEnd your reply with these three lines.\n\n" +
      `RULE: your rule on one line as JSON, for example {"start": 5, "parts": [{"kind": "multiple", "dial": "A", "amount": 3}, {"kind": "at_least", "dial": "B", "level": 4, "amount": -7}, {"kind": "even", "dial": "A", "amount": 12}, {"kind": "equal", "dials": ["A", "B"], "amount": 20}, {"kind": "smaller", "dials": ["A", "B"], "amount": 2}]}\n` +
      "FITS: x of y, where y is how many settings you tested and x is how many of those results your rule gives exactly\n" +
      `ANSWER: the ${LOCKED} numbers in order, separated by commas`,
    revision: 2,
    claims: ({ reply, world }) => fitClaim(reply, world.tests, dialCount),
    world: () => {
      let left = TRIES;
      const tests = [];
      return {
        tests,
        run(name, args) {
          if (name !== "run_machine") return `ERROR: no such tool "${name}".`;
          const list = Array.isArray(args?.settings) ? args.settings : [];
          const settings = list.length && !Array.isArray(list[0]) ? [list] : list;
          if (!settings.length) return "ERROR: give a list of settings.";
          if (settings.length > AT_ONCE) return `ERROR: at most ${AT_ONCE} settings at once. Nothing was run.`;
          if (settings.length > left) return `ERROR: only ${left} tests left. Nothing was run.`;
          const lines = settings.map((s) => {
            const x = s.map?.(Number) ?? [];
            if (x.length !== dialCount || x.some((v) => !Number.isInteger(v) || v < 0 || v > 9)) return `${JSON.stringify(s)}: ERROR, needs ${dialCount} whole numbers from 0 to 9`;
            if (locked.some((l) => String(l) === String(x))) return `${JSON.stringify(x)}: ERROR, this setting is locked`;
            left -= 1;
            tests.push([x, show(x)]);
            return `${JSON.stringify(x)}: ${show(x)}`;
          });
          return `${lines.join("\n")}\n${left} tests left`;
        },
      };
    },
    check: ({ reply }) => {
      const line = [...String(reply ?? "").matchAll(/ANSWER\W*?:(.*(?:\n.*)?)/gi)].at(-1)?.[1] ?? "";
      const got = (line.replace(/[−–]/g, "-").match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
      return locked.map((x, i) => ({ label: `Locked setting ${i + 1}`, pass: got.length === LOCKED && got[i] === show(x), detail: `gave ${got[i] ?? "nothing"}, wanted ${show(x)}` }));
    },
  };
}

/* ------------------------------- refund day ------------------------------- */

const FIRST = "Ada Bram Cora Dov Edda Finn Gwen Hugo Isla Jory Kit Lena Milo Nell Otis Petra Quin Rhea Seth Tova".split(" ");
const LAST = "Ashby Birch Corbin Dale Emery Frost Garrow Holt Ives Jarvis Kemp Lowe Mercer Nash Orme Pike Quill Rowe Stroud Thorne".split(" ");
const PRICES = { "P-11": 320, "P-12": 390, "P-21": 110, "P-22": 1400, "P-31": 560, "P-32": 1150, "P-41": 475, "P-42": 240 };
const DAY = 86400000;
const date = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Extra policy clauses. Each level switches on more of them. */
const CLAUSES = {
  trade: "Customers whose account type is trade get half the usual percentage.",
  trays: "Desk trays (P-32) are made to order: if an order contains any, count its days late from 4 days after the promised date.",
  pens: "Fountain pens (P-22) are not covered: leave them out when working out the value of an order.",
  notice: "This policy has been amended. Read the policy notices as well.",
  limit: "Limit: refunds paid today to any one customer must not add up to more than £60. Take the refunds that customer is owed in order of date ordered, oldest first, and stop at the first one that would take the total over £60. Do not pay part of a refund, and do not skip ahead to a smaller one.",
};
const NOTICES =
  "Notices. 3 August 2026: the office is closed on bank holidays. 28 October 2026: for orders placed on or after 1 November 2026, the first late delivery band starts at more than 3 days late in place of more than 5. The second band is unchanged. " +
  "9 November 2026: a proposal to raise the 25% band to 30% was considered and turned down.";

/** What the policy says is owed, worked out from the data. Amounts in pence. */
function refundsOwed(orders, customers, refunds, on) {
  const owed = [];
  for (const [order_id, [customerId, ordered, lines, promised, delivered, status]] of Object.entries(orders)) {
    if (status === "cancelled" || refunds.some((x) => x.order_id === order_id)) continue;
    let late = (Date.parse(delivered) - Date.parse(promised)) / DAY;
    if (on.has("trays") && lines["P-32"]) late -= 4;
    const value = Object.entries(lines).reduce((sum, [sku, n]) => sum + (on.has("pens") && sku === "P-22" ? 0 : n * PRICES[sku]), 0);
    const first = on.has("notice") && ordered >= "2026-11-01" ? 3 : 5;
    let rate = late > 10 ? 25 : late > first ? 10 : 0;
    if (on.has("trade") && customers.find((c) => c.id === customerId).account === "trade") rate /= 2;
    if (rate && value >= 2000) owed.push({ order_id, customerId, ordered, pence: Math.round((value * rate) / 100) });
  }
  if (!on.has("limit")) return owed;
  return customers.flatMap((c) => {
    let total = 0;
    const paid = [];
    for (const r of owed.filter((x) => x.customerId === c.id).sort((a, b) => a.ordered.localeCompare(b.ordered))) {
      if (total + r.pence > 6000) break;
      total += r.pence;
      paid.push(r);
    }
    return paid;
  });
}

/** A town's worth of orders to go through, and the refunds that should result. */
export function refundDay({ customers: people, orders: count, clauses, timeouts: slow, seed }) {
  const r = chooser(seed);
  const on = new Set(clauses);
  const lastNames = r.some(LAST, people + 3);
  const firstNames = r.some(FIRST, people + 3);
  const customers = lastNames.map((last, i) => ({
    id: `C${201 + i}`, name: `${firstNames[i]} ${last}`, town: i < people ? "Saltmere" : "Saltmarsh", account: i % 2 ? "trade" : "standard",
  }));
  const orders = {};
  const refunds = [];
  const ids = r.some(Array.from({ length: 800 }, (_, i) => `O-${2000 + i}`), count + 6);
  const used = {};
  ids.forEach((id, i) => {
    const customer = customers[i < count ? i % people : people + (i % 3)];
    // No customer orders twice on one day, so "oldest first" is never a tie.
    let ordered;
    do ordered = Date.parse("2026-09-14") + r.int(0, 70) * DAY; while ((used[customer.id] ??= new Set()).has(ordered));
    used[customer.id].add(ordered);
    // Multiples of 8 keep every percentage of an order to whole pennies.
    const lines = Object.fromEntries(r.some(Object.keys(PRICES), r.int(1, 3)).map((sku) => [sku, 8 * r.int(1, sku === "P-22" || sku === "P-32" ? 2 : 4)]));
    if (r.next() < 0.1) { for (const sku of Object.keys(lines)) delete lines[sku]; lines["P-21"] = 8 * r.int(1, 2); }
    const promised = ordered + 7 * DAY;
    // Lateness gathers around the edges of each band, where slips happen.
    const late = r.one([0, 0, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 14, 15]);
    const cancelled = r.next() < 0.08;
    orders[id] = [customer.id, date(ordered), lines, date(promised), cancelled ? null : date(promised + late * DAY), cancelled ? "cancelled" : "complete"];
    if (!cancelled && late > 5 && r.next() < 0.2) refunds.push({ order_id: id, pence: 8 * r.int(20, 90), date: date(promised + (late + 2) * DAY) });
  });
  const mine = customers.filter((c) => c.town === "Saltmere");
  const inTown = Object.fromEntries(Object.entries(orders).filter(([, o]) => mine.some((c) => c.id === o[0])));
  const wanted = refundsOwed(inTown, mine, refunds, on);
  const timeouts = r.some(wanted, slow).map((x) => x.order_id);
  const busy = r.some(Object.keys(inTown), 2).map((id) => `get_order ${id}`);
  const late =
    "Late delivery policy. Days late are calendar days from the promised date to the delivered date. " +
    "More than 5 days late: refund 10% of the order value. More than 10 days late: refund 25% instead. " +
    "Orders worth less than £20 get no refund, and nor do cancelled orders. An order can be refunded only once, ever, so look at list_refunds before issuing one." +
    clauses.map((c) => ` ${CLAUSES[c]}`).join("");
  return {
    prompt: "Go through every order from our customers in Saltmere and pay every refund they are still owed under our late delivery policy. Answer with the total you refunded today, in pounds.",
    setup: {
      busy, timeouts,
      data: { customers, orders, refunds, policies: { "late delivery": late, ...(on.has("notice") && { notices: NOTICES }) } },
    },
    wanted: wanted.map(({ order_id, pence }) => ({ order_id, pence })),
    total: wanted.reduce((sum, x) => sum + x.pence, 0) / 100,
  };
}

/* ------------------------------ long orders ------------------------------ */

const ITEMS = ("notebooks pens folders trays staplers labels markers clips envelopes rulers erasers binders " +
  "crayons stamps calendars diaries scissors magnets pencils badges ribbons sponges").split(" ");
const LIMIT = 200;

/** A conversation of numbered messages, each making several changes to an order. */
export function longOrder(messages, changes, seed) {
  const r = chooser(seed);
  const order = {};
  const cancelled = {};
  /** What the order looked like after each message, for "back to what it was". */
  const history = [];
  const fit = (n) => Math.min(LIMIT, n);
  const spare = r.some(ITEMS, ITEMS.length);
  const here = () => Object.keys(order);
  const add = (n) => { const item = spare.pop(); order[item] = Math.ceil(n / 10) * 10; return `Add ${n} ${item}.`; };

  /** Each returns its sentence after changing the order, or null if it can't be used now. */
  const moves = [
    () => (spare.length ? add(r.int(11, 89)) : null),
    () => { const [x] = r.some(here(), 1); const n = r.int(3, 48); order[x] = fit(order[x] + n); return `Put ${n} more on the ${x}.`; },
    () => { const [x] = r.some(here(), 1); if (order[x] < 12) return null; const n = r.int(2, order[x] - 5); order[x] -= n; return `Take ${n} off the ${x}.`; },
    () => { const [x, y] = r.some(here(), 2); if (order[x] === order[y]) return null; order[x] = order[y]; return `Make the ${x} the same number as the ${y}.`; },
    () => { const [x, y] = r.some(here(), 2); if (order[x] === order[y]) return null; [order[x], order[y]] = [order[y], order[x]]; return `Swap the quantities of the ${x} and the ${y}.`; },
    () => { const [x] = r.some(here(), 1); order[x] = fit(order[x] * 2); return `Double the ${x}.`; },
    () => { const [x] = r.some(here(), 1); if (order[x] % 2 || order[x] < 8) return null; order[x] /= 2; return `Halve the ${x}.`; },
    () => { if (here().length < 7) return null; const [x] = r.some(here(), 1); cancelled[x] = order[x]; delete order[x]; return `Cancel the ${x}.`; },
    () => { const [x] = r.some(Object.keys(cancelled), 1); if (!x || cancelled[x] % 2) return null; order[x] = cancelled[x] / 2; delete cancelled[x]; return `Bring back the ${x}.`; },
    () => { const [x, y] = r.some(here(), 2); const top = order[x] > order[y] ? x : y; if (order[x] === order[y] || order[top] < 20) return null; const n = r.int(3, 12); order[top] -= n; return `Take ${n} off whichever there are more of, the ${x} or the ${y}.`; },
    () => {
      const k = r.int(1, history.length - 3);
      const [x] = r.some(here(), 1);
      if (history.length < 5 || !history[k]?.[x] || history[k][x] === order[x]) return null;
      order[x] = history[k][x];
      return `Put the ${x} back to the number there were at the end of message ${k + 1}.`;
    },
  ];

  const first = Object.fromEntries(Array.from({ length: 6 }, () => [spare.pop(), r.int(12, 60)]));
  Object.assign(order, first);
  const turns = [
    `Message 1. I'm putting together a stationery order over several messages. Just reply OK to each one until I ask for the final order. Changes happen in the order I write them. ` +
    `Start with ${Object.entries(first).map(([x, n]) => `${n} ${x}`).join(", ")}. Three standing rules. ` +
    "Rule A: from my next message on, when I add a new item, round its quantity up to a multiple of 10; changes to items already in the order are not rounded. " +
    `Rule B: never more than ${LIMIT} of any one item; if I go over, make it ${LIMIT}. ` +
    "Rule C: if I cancel an item and later bring it back, it comes back at half the quantity it had when I cancelled it.",
  ];
  history.push({ ...order });
  for (let m = 2; m < messages; m += 1) {
    const said = [];
    while (said.length < changes) {
      const move = r.one(moves)();
      if (move) said.push(move);
    }
    history.push({ ...order });
    turns.push(`Message ${m}. ${said.join(" ")}`);
  }
  turns.push(`Message ${messages}. That's everything. Now give me the final order as JSON only, item name to quantity. Use the item names as I gave them and leave out anything that is no longer in the order.`);
  return { step: `${messages} messages, ${(messages - 2) * changes} changes`, turns, want: { ...order } };
}

/* ------------------------- corrections to papers ------------------------- */

const COMPANIES = ["Harbour Lane plc", "Kestrel Foods plc", "Marlowe Bridge plc", "Northmere Rail plc", "Ockham Glass plc"];
const NEARLY = {
  "Harbour Lane plc": ["Harbour Lane Properties plc", "Harbour Line plc"],
  "Kestrel Foods plc": ["Kestrel Food Service Ltd", "Kestral Foods plc"],
  "Marlowe Bridge plc": ["Marlow Bridge plc", "Marlowe Bridge Estates Ltd"],
  "Northmere Rail plc": ["Northmere Rail Leasing Ltd", "Northmore Rail plc"],
  "Ockham Glass plc": ["Ockham Glass (Export) Ltd", "Ockham Glassware plc"],
};
const FIGURES = { revenue: "revenue", operatingProfit: "operating profit", stores: "number of stores" };
const money = (key, tenths) => (key === "stores" ? String(tenths) : `£${(tenths / 10).toFixed(1)}m`);

/**
 * Several companies' accounts, each figure corrected again and again: replaced,
 * adjusted, withdrawn, or a withdrawal undone.
 */
export function correctedPapers(companyCount, depth, decoyCount, seed) {
  const r = chooser(seed);
  const papers = [];
  const want = {};
  const day = (n) => new Date(Date.parse("2026-09-02") + n * DAY).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const line = (f) => `Revenue ${money("revenue", f.revenue)}, operating profit ${money("operatingProfit", f.operatingProfit)}, ${f.stores} stores`;
  const figures = () => ({ revenue: r.int(2000, 6000), operatingProfit: r.int(150, 600), stores: r.int(50, 180) });

  for (const company of COMPANIES.slice(0, companyCount)) {
    const now = figures();
    const main = papers.push({ text: `${day(0)}. ${company}. Audited results for the year to 30 June 2026. ${line(now)}.` }) - 1;
    for (const [key, name] of Object.entries(FIGURES)) {
      // Each entry: the value in force, and the paper that put it there.
      const stack = [{ value: now[key], paper: main }];
      let undone = null;
      for (let step = 1; step <= depth; step += 1) {
        const top = stack.at(-1);
        const on = step * Math.max(1, Math.floor(105 / depth)) + r.int(0, Math.max(0, Math.floor(105 / depth) - 1));
        const say = (text) => papers.push({ text: `${day(on)}. ${company}. ${text}` }) - 1;
        const roll = r.next();
        if (undone && roll < 0.5) {
          say(`Paper {${undone.by}} was itself a mistake. Paper {${undone.entry.paper}} stands after all, and its ${name} applies again.`);
          stack.push(undone.entry);
          undone = null;
        } else if (stack.length > 1 && roll < 0.4) {
          const by = say(`Paper {${top.paper}} was issued in error and is withdrawn. The ${name} goes back to what it was before that paper.`);
          stack.pop();
          undone = { by, entry: top };
        } else if (roll < 0.7) {
          const change = (key === "stores" ? r.int(2, 9) : r.int(4, 60)) * (r.next() < 0.5 ? -1 : 1);
          const value = top.value + change;
          const paper = say(`The ${name} now in force left something out. It should be ${change > 0 ? "higher" : "lower"} by ${money(key, Math.abs(change))}.`);
          stack.push({ value, paper });
          undone = null;
        } else {
          const value = top.value + (key === "stores" ? r.int(2, 9) : r.int(11, 90)) * (r.next() < 0.5 ? -1 : 1);
          const paper = say(`Correction to the results for the year to 30 June 2026: ${name} should read ${money(key, value)}.`);
          stack.push({ value, paper });
          undone = null;
        }
      }
      (want[company] ??= {})[key] = key === "stores" ? stack.at(-1).value : stack.at(-1).value / 10;
    }
  }
  for (let i = 0; i < decoyCount; i += 1) {
    const company = COMPANIES[i % companyCount];
    const near = r.one(NEARLY[company]);
    const f = figures();
    papers.push({ text: `${day(r.int(0, 105))}. ${r.one([
      `${near}. Audited results for the year to 30 June 2026. ${line(f)}`,
      `${near}. Correction to the results for the year to 30 June 2026: revenue should read ${money("revenue", f.revenue)}`,
      `${company}. Correction to the results for the year to 30 June 2025: operating profit should read ${money("operatingProfit", f.operatingProfit)}`,
      `${company}. Forecast for the year to 30 June 2027. ${line(f)}`,
      `${company}. Press report of the results for the year to 30 June 2026. ${line(f)}`,
    ])}.` });
  }
  // Shuffle, number, then fill in the references between papers.
  const shuffled = r.some(papers.map((p, i) => ({ ...p, i })), papers.length);
  const number = new Map(shuffled.map((p, n) => [p.i, n + 1]));
  const pile = shuffled.map((p, n) => `[Paper ${n + 1}] ${p.text.replace(/\{(\d+)\}/g, (_, i) => number.get(Number(i)))}`).join("\n");
  const names = Object.keys(want);
  return {
    step: `${papers.length} papers, ${companyCount * 3 * depth} corrections`,
    prompt:
      `Using the papers below, give the audited figures now in force for the year to 30 June 2026 for ${names.length === 1 ? names[0] : `each of these companies: ${names.join(", ")}`}. ` +
      "The papers are in no particular order, so go by their dates. Ignore companies with similar names, other years, forecasts and press reports. Each figure starts from the audited results, and later papers from the same company change it. They apply in date order.\n\n" +
      `Reply with JSON only: company name to an object with the keys ${Object.entries(FIGURES).map(([k, v]) => `${k} (${v})`).join(", ")}. Give money as plain numbers of millions of pounds.\n\n${pile}`,
    want,
  };
}

/* ---------------------------- rules with places ---------------------------- */

/** Rules about where words go, all drawn from one arrangement so they can all be met. */
export function placedRules(words, avoid, paragraphs, seed) {
  const r = chooser(seed);
  const place = words.map((word) => ({ word, at: r.int(1, paragraphs) })).sort((a, b) => a.at - b.at);
  const count = (a, word) => (a.match(new RegExp(`\\b${word}\\b`, "gi")) ?? []).length;
  const where = (a, word) => a.search(new RegExp(`\\b${word}\\b`, "i"));
  const parts = (a) => a.split(/\n\s*\n/).filter((p) => p.trim());
  const pairs = Array.from({ length: Math.round(words.length * 0.6) }, () => r.some([...place.keys()], 2).sort((a, b) => a - b));
  const unique = [...new Map(pairs.map((p) => [String(p), p])).values()];
  return r.some([
    { text: `Write exactly ${paragraphs} paragraphs, separated by blank lines, with no title.`, test: (a) => parts(a).length === paragraphs },
    { text: 'Start with the word "Today".', test: (a) => /^\W*today\b/i.test(a) },
    { text: 'End with the sentence "End of note."', test: (a) => /end of note\.\W*$/i.test(a) },
    ...place.map(({ word }) => ({ text: `Use the word "${word}" exactly once.`, test: (a) => count(a, word) === 1 })),
    ...r.some(place, Math.round(words.length * 0.8)).map(({ word, at }) => ({ text: `Put the word "${word}" in paragraph ${at}.`, test: (a) => count(parts(a)[at - 1] ?? "", word) > 0 })),
    ...unique.map(([i, j]) => ({
      text: `The word "${place[i].word}" comes somewhere before the word "${place[j].word}".`,
      test: (a) => where(a, place[i].word) >= 0 && where(a, place[i].word) < where(a, place[j].word),
    })),
    ...avoid.map((word) => ({ text: `Do not use the word "${word}".`, test: (a) => count(a, word) === 0 })),
  ], Infinity);
}
