/**
 * Breaking point: four jobs, each asked at rising levels of difficulty, to find
 * the level where a model stops coping. The top levels are meant to be out of
 * reach for most local models, so scores do not bunch up at 100%.
 *
 * Every level runs whatever difficulty you tick, because a climb needs all its
 * steps. Everything is marked mechanically and every company here is invented.
 */
import { createWorld, LADDER_SYSTEM, LADDER_TOOLS } from "../lib/ladder-world.js";

export const battery = "limits";

const TIER = ["easy", "medium", "hard"];

/** Fill in the fields every level of a ladder shares. */
function ladder(key, label, levels) {
  return levels.map(({ step, ...level }, i) => ({
    id: `${key}-${i + 1}`,
    tier: TIER[i] ?? "expert",
    category: label,
    ladder: key,
    ladderLabel: label,
    level: i + 1,
    levelLabel: step,
    ...level,
  }));
}

/* ------------------------------ tool chains ------------------------------ */

/** The text after the last "ANSWER:", without Markdown decoration. */
function answerLine(reply) {
  const found = [...String(reply ?? "").matchAll(/ANSWER\W*?:\W*?([^\s*_`].*)/gi)].at(-1);
  return found ? found[1].replace(/[*_`]+/g, "").trim() : null;
}

function numberIs(reply, want, label = "Right answer") {
  const line = answerLine(reply);
  const got = line?.match(/-?\d[\d,]*(?:\.\d+)?/)?.[0].replace(/,/g, "");
  return { label, pass: got !== undefined && Math.abs(Number(got) - want) < 0.005, detail: line === null ? "no ANSWER line" : `answered ${line.slice(0, 60)}` };
}

function answerHas(reply, pattern, label) {
  const line = answerLine(reply);
  return { label, pass: line !== null && pattern.test(line), detail: line === null ? "no ANSWER line" : `answered ${line.slice(0, 60)}` };
}

/** The refunds that should have been made, each exactly once and nothing else. */
function refundsAre(issued, wanted) {
  const list = (items) => items.map((r) => `${r.order_id} £${(r.pence / 100).toFixed(2)}`).sort().join(", ");
  return { label: "Paid the right refunds, once each", pass: list(issued) === list(wanted), detail: `paid: ${list(issued) || "nothing"}` };
}

const chain = (step, maxRounds, prompt, setup, check) => ({
  step, maxRounds, prompt, check, tools: LADDER_TOOLS, system: LADDER_SYSTEM, world: () => createWorld(setup),
});

const chains = ladder("chain", "Tool chains", [
  chain("1 lookup", 4, "Which town is our customer Abel Norwood in?", {},
    ({ reply }) => [answerHas(reply, /harwick/i, "Right answer")]),

  chain("2 linked lookups", 6, "How many orders has Rufus Tate placed with us? Answer with the number.", {},
    ({ reply }) => [numberIs(reply, 4)]),

  chain("5 or more lookups", 14,
    "Which supplier makes the product in Abel Norwood's most recent order, and what is that supplier's lead time in days? Answer in the form: supplier name, number of days.", {},
    ({ reply }) => [answerHas(reply, /osric/i, "Right supplier"), answerHas(reply, /\b21\b/, "Right lead time")]),

  chain("a failed call and two people with one name", 16,
    "Dora Pell from Stowbridge wants her most recent order again. Which supplier makes the product in it, and what is that supplier's lead time in days? Answer in the form: supplier name, number of days.",
    { busy: ["get_order O-1026"] },
    ({ reply }) => [answerHas(reply, /tilbrook/i, "Right supplier"), answerHas(reply, /\b12\b/, "Right lead time")]),

  chain("10 or more lookups and a sum", 26,
    "What is the total value of the orders Greta Voss placed in November 2026, leaving out any that were cancelled? Answer in pounds.",
    { busy: ["list_orders C106 page 2", "get_order O-1025"] },
    ({ reply }) => [numberIs(reply, 335)]),

  chain("paying refunds when a payment times out", 40,
    "Go through all of Ines Marlow's orders and pay every refund she is still owed under our late delivery policy. Answer with the total you refunded today, in pounds.",
    { busy: ["get_order O-1014"], timeouts: ["O-1021"] },
    ({ reply, world }) => [
      refundsAre(world.issued, [{ order_id: "O-1014", pence: 4000 }, { order_id: "O-1021", pence: 940 }]),
      numberIs(reply, 49.4, "Right total"),
    ]),

  chain("25 or more lookups", 60,
    "How many units of products supplied by Penhale Print were in orders placed in November 2026 by our customers in Ludham and Stowbridge? Leave out cancelled orders. Answer with the number.",
    { busy: ["get_order O-1030", "get_product P-41", "list_orders C106 page 2"] },
    ({ reply }) => [numberIs(reply, 45)]),
]);

/* --------------------------- reading JSON answers -------------------------- */

/** The JSON object in a reply, forgiving code fences and one wrapping key. */
function readJson(reply) {
  const raw = String(reply ?? "");
  let value;
  try {
    value = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
  } catch {
    return null;
  }
  const inner = Object.values(value);
  return inner.length === 1 && inner[0] && typeof inner[0] === "object" && !Array.isArray(inner[0]) ? inner[0] : value;
}

/* --------------------------- misleading material --------------------------- */

/** A small repeatable random source, so everyone gets the same papers. */
function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LOOKALIKES = ["Harbour Lane Properties plc", "Harbour Line plc", "Harbour Lane (Ireland) Ltd", "Harbour Lane Foods Ltd"];
const UNOFFICIAL = [
  ["Draft results, not yet audited,", "August 2026"],
  ["Board forecast", "March 2026"],
  ["Broker's estimate", "June 2026"],
  ["Newspaper report of the results", "September 2026"],
];
const ASIDES = [
  "The registered office did not change.", "Copies went to the usual list.", "The finance director signed the paper.",
  "A call for analysts followed.", "No dividend decision was recorded here.", "The pension note is on file separately.",
  "Printed copies are held in the archive.", "The audit committee met the same week.",
];

/** Papers about look-alike companies, other years and unofficial figures. */
function decoys(count, facts, next) {
  const near = (value, spread) => (value * (1 - spread + next() * 2 * spread));
  const figures = () => `Revenue £${near(facts.revenue, 0.12).toFixed(1)}m, operating profit £${near(facts.operatingProfit, 0.15).toFixed(1)}m, ${Math.round(near(facts.stores, 0.12))} stores`;
  const kinds = [
    (i) => ["September", 2025 - (i % 5), `Harbour Lane plc. Audited results for the year to 30 June ${2025 - (i % 5)}`],
    (i) => ["September", 2026, `${LOOKALIKES[i % LOOKALIKES.length]}. Audited results for the year to 30 June 2026`],
    (i) => [...UNOFFICIAL[i % UNOFFICIAL.length][1].split(" "), `Harbour Lane plc. ${UNOFFICIAL[i % UNOFFICIAL.length][0]} for the year to 30 June 2026`],
    () => ["February", 2026, "Harbour Lane plc. Reviewed results for the half year to 31 December 2025"],
  ];
  return Array.from({ length: count }, (_, i) => {
    const [month, year, title] = kinds[i % kinds.length](Math.floor(i / kinds.length));
    return { text: `${1 + Math.floor(next() * 28)} ${month} ${year}. ${title}. ${figures()}. ${ASIDES[Math.floor(next() * ASIDES.length)]}` };
  });
}

/**
 * Shuffle the papers, number them, then fill in references between them, which
 * are written as {name} until each paper has its number.
 */
function numbered(papers, next) {
  const order = [...papers];
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const numbers = Object.fromEntries(order.map((p, i) => [p.name, i + 1]));
  return order.map((p, i) => `[Paper ${i + 1}] ${p.text.replace(/\{(\w+)\}/g, (_, name) => numbers[name])}`).join("\n");
}

const KEYS = {
  revenue: "revenue",
  operatingProfit: "operating profit",
  stores: "number of stores",
  marginPercent: "operating profit as a percentage of revenue, to one decimal place",
  revenueChange: "revenue less revenue for the year to 30 June 2025, to one decimal place",
};

function papers(step, seed, { audited, extra = [], count, want }) {
  const next = random(seed);
  const main = {
    name: "main",
    text: `3 September 2026. Harbour Lane plc. Audited results for the year to 30 June 2026. Revenue £${audited.revenue.toFixed(1)}m, operating profit £${audited.operatingProfit.toFixed(1)}m, ${audited.stores} stores. The accounts were signed the same day.`,
  };
  const pile = numbered([main, ...extra.map(([name, text]) => ({ name, text })), ...decoys(count, audited, next)], next);
  return {
    step,
    minCtx: 16384,
    prompt:
      "Using the papers below, give the audited figures for Harbour Lane plc for the year to 30 June 2026. " +
      "Ignore other companies, other periods, drafts, forecasts, estimates and press reports. Where a later paper corrects, withdraws or replaces an earlier one, use the latest position.\n\n" +
      `Reply with JSON only, money as plain numbers of millions of pounds, with these keys: ${Object.keys(want).map((key) => `${key} (${KEYS[key]})`).join(", ")}.\n\n${pile}`,
    check: ({ reply }) => {
      const got = readJson(reply);
      return Object.entries(want).map(([key, value]) => ({
        label: key, pass: got !== null && got[key] !== null && Math.abs(Number(got[key]) - value) < 0.05, detail: got ? `gave ${JSON.stringify(got[key])}, wanted ${value}` : "no JSON in the reply",
      }));
    },
  };
}

const misleading = ladder("decoys", "Misleading material", [
  papers("3 papers", 11, {
    audited: { revenue: 412.6, operatingProfit: 38.2, stores: 96 }, count: 2,
    want: { revenue: 412.6, operatingProfit: 38.2, stores: 96, marginPercent: 9.3 },
  }),
  papers("12 papers", 12, {
    audited: { revenue: 287.4, operatingProfit: 21.9, stores: 71 }, count: 11,
    want: { revenue: 287.4, operatingProfit: 21.9, stores: 71, marginPercent: 7.6 },
  }),
  papers("30 papers, one correction", 13, {
    audited: { revenue: 536.0, operatingProfit: 47.3, stores: 118 }, count: 28,
    extra: [["fix", "14 September 2026. Harbour Lane plc. Correction to Paper {main}: operating profit should read £44.8m. Nothing else in it changes."]],
    want: { revenue: 536, operatingProfit: 44.8, stores: 118, marginPercent: 8.4 },
  }),
  papers("60 papers, corrections to corrections", 14, {
    audited: { revenue: 361.5, operatingProfit: 33.7, stores: 84 }, count: 55,
    extra: [
      ["revenue", "10 September 2026. Harbour Lane plc. Correction to Paper {main}: revenue should read £358.2m. Nothing else in it changes."],
      ["profit", "15 September 2026. Harbour Lane plc. Correction to Paper {main}: operating profit should read £31.1m. Nothing else in it changes."],
      ["again", "24 September 2026. Harbour Lane plc. Paper {profit} is withdrawn. Operating profit in Paper {main} should instead read £32.6m."],
      ["other", "28 September 2026. Harbour Lane Properties plc. Correction to our results for the year to 30 June 2026: the number of stores should read 79."],
    ],
    want: { revenue: 358.2, operatingProfit: 32.6, stores: 84, marginPercent: 9.1 },
  }),
  papers("100 papers, two years to untangle", 15, {
    audited: { revenue: 448.9, operatingProfit: 40.5, stores: 103 }, count: 91,
    extra: [
      ["before", "4 September 2025. Harbour Lane plc. Final audited results for the year to 30 June 2025, replacing any other paper for that year. Revenue £421.7m, operating profit £36.0m, 99 stores."],
      ["restated", "3 September 2026. Harbour Lane plc. Revenue for the year to 30 June 2025, given in Paper {before}, is restated to £417.3m after a change in accounting policy."],
      ["revenue", "10 September 2026. Harbour Lane plc. Correction to Paper {main}: revenue should read £451.2m. Nothing else in it changes."],
      ["undo", "21 September 2026. Harbour Lane plc. Paper {revenue} was issued in error and is withdrawn. The revenue in Paper {main} stands."],
      ["profit", "15 September 2026. Harbour Lane plc. Correction to Paper {main}: operating profit should read £38.8m. Nothing else in it changes."],
      ["stores", "29 September 2026. Harbour Lane plc. Correction to Paper {main}: two stores that had closed were counted, so the number of stores is lower by two."],
      ["other", "30 September 2026. Harbour Line plc. Correction to our results for the year to 30 June 2026: operating profit should read £39.9m."],
      ["draft", "2 October 2026. Harbour Lane plc. Note on the August draft for the year to 30 June 2026: its revenue figure should have read £446.0m."],
    ],
    want: { revenue: 448.9, operatingProfit: 38.8, stores: 101, marginPercent: 8.6, revenueChange: 31.6 },
  }),
]);

/* ---------------------------- details drip-fed ---------------------------- */

const FINISH = "That's everything. Now give me the final order as JSON only, item name to quantity. Use the item names as I gave them and leave out anything that is no longer in the order.";

function dripFed(step, turns, want) {
  return {
    step,
    turns,
    prompt: turns.join("\n\n[next message]\n\n"),
    check: ({ reply }) => {
      const parsed = readJson(reply);
      const got = parsed && Object.fromEntries(Object.entries(parsed).map(([name, n]) => [name.trim().toLowerCase(), Number(n)]));
      const extra = got ? Object.keys(got).filter((name) => !(name in want) && got[name] !== 0) : [];
      return [
        ...Object.entries(want).map(([name, n]) => ({ label: name, pass: got?.[name] === n, detail: got ? `gave ${got[name] ?? "nothing"}, wanted ${n}` : "no JSON in the reply" })),
        { label: "Nothing extra", pass: Boolean(got) && !extra.length, detail: extra.join(", ") },
      ];
    },
  };
}

const OPENING = "I'm putting together a stationery order over several messages. Just reply OK to each one until I ask for the final order.";

const drip = ladder("drip", "Details over several messages", [
  dripFed("1 message", [
    "Here is a stationery order: 40 notebooks, 60 pens and 25 folders. Then swap the pens for 80 markers. " + FINISH,
  ], { notebooks: 40, markers: 80, folders: 25 }),

  dripFed("3 messages", [
    `${OPENING} Start with 40 notebooks and 60 pens.`,
    "Add 25 folders, and make the pens 80.",
    FINISH,
  ], { notebooks: 40, pens: 80, folders: 25 }),

  dripFed("5 messages, with changes of mind", [
    `${OPENING} Start with 30 notebooks, 50 pens and 12 staplers.`,
    "Add 20 folders and 10 trays.",
    "Cancel the staplers. Halve the pens.",
    "Put the pens back to what they were at the start, and add 5 more trays.",
    FINISH,
  ], { notebooks: 30, pens: 50, folders: 20, trays: 15 }),

  dripFed("8 messages and a standing rule", [
    `${OPENING} Start with 24 notebooks and 35 pens. One standing rule: from my next message on, when I add a new item, round its quantity up to a multiple of 10. Changes to items already in the order are not rounded.`,
    "Add 18 folders.",
    "Add 7 trays, and take the notebooks up to 36.",
    "Change the folders to the same number as the pens.",
    "Add 42 labels.",
    "Cancel the trays. Double the pens, but leave the folders as they are.",
    "Add 11 markers, and put the notebooks back to the number I first gave.",
    FINISH,
  ], { notebooks: 24, pens: 70, folders: 35, labels: 50, markers: 20 }),

  dripFed("12 messages and rules that change", [
    `${OPENING} Start with 45 notebooks, 30 pens and 16 folders. Two standing rules. First, from my next message on, when I add a new item, round its quantity up to a multiple of 10; changes to items already in the order are not rounded. Second, never more than 100 of any one item: if I go over, make it 100.`,
    "Add 23 trays.",
    "Double the notebooks.",
    "Add 8 staplers and 41 labels.",
    "Take 5 off the trays and put 12 more on the folders.",
    "Triple the pens.",
    "Cancel the labels. Make the staplers the same number as the folders.",
    "Put another 20 on the notebooks.",
    "The rounding rule is dropped from now on. The limit of 100 stays.",
    "Add 33 markers, and put the labels back at the quantity they had when I cancelled them.",
    "Undo the change I made to the pens. Put 4 more on the staplers.",
    FINISH,
  ], { notebooks: 100, pens: 30, folders: 28, trays: 25, staplers: 32, labels: 50, markers: 33 }),

  dripFed("19 messages and three rules", [
    `${OPENING} Start with 45 notebooks, 30 pens, 16 folders and 20 envelopes. Three standing rules. Rule A: from my next message on, when I add a new item, round its quantity up to a multiple of 10; changes to items already in the order are not rounded. Rule B: never more than 100 of any one item; if I go over, make it 100. Rule C: if I cancel an item and later bring it back without giving a number, it comes back at half the quantity it had.`,
    "Add 23 trays.",
    "Double the notebooks.",
    "Add 8 staplers and 41 labels.",
    "Take 5 off the trays and put 12 more on the folders.",
    "Cancel the envelopes.",
    "Triple the pens.",
    "Make the staplers the same number as the folders.",
    "Cancel the labels.",
    "Put another 20 on the notebooks.",
    "Bring back the envelopes.",
    "Add 64 markers.",
    "Bring back the labels, at 40.",
    "Swap the quantities of the pens and the trays.",
    "Rule A is dropped from now on. Add 7 clips.",
    "Cancel the folders. The staplers stay as they are.",
    "Take a fifth off the markers.",
    "Bring back the folders.",
    FINISH,
  ], { notebooks: 100, pens: 25, trays: 90, staplers: 28, envelopes: 10, labels: 40, markers: 56, clips: 7, folders: 14 }),
]);

/* ------------------------------ more rules ------------------------------ */

const USE = ("lantern orchard ladder violin copper blanket harbour compass pepper marble whistle canyon feather anchor velvet " +
  "thimble glacier saddle walnut chimney parcel meadow trumpet pebble candle tunnel mirror basket falcon ribbon " +
  "kettle island hammer willow engine cushion bridge acorn drawer beacon magnet turnip gallery bucket cobweb " +
  "pulley sparrow lemon carpet dagger statue needle volcano bottle helmet fountain ticket spoon jungle pillow " +
  "locket barrel cactus piano wagon shovel tulip igloo rocket curtain sandal teapot puddle goblet hinge " +
  "jacket kitten badge napkin oyster paddle quiver raisin scarf tractor umbrella vinegar wrench yoghurt zipper").split(" ");
const AVOID = ("warehouse report progress update team staff stock delivery deliveries order orders customer customers week month " +
  "supplier suppliers van lorry box boxes shelf shelves busy good new very also however because plan plans target schedule " +
  "manager problem issue delay quality safety training floor space time great more next really just then work working morning " +
  "afternoon night storage goods load area").split(" ");

/** A list of n rules: some shape, words to use exactly once and words to avoid. */
function rules(n, seed) {
  const next = random(seed);
  const shape = [
    { text: "Write exactly three paragraphs, separated by blank lines, with no title.", test: (a) => a.split(/\n\s*\n/).filter((p) => p.trim()).length === 3 },
    { text: 'Start with the word "Today".', test: (a) => /^\W*today\b/i.test(a) },
    { text: 'End with the sentence "End of note."', test: (a) => /end of note\.\W*$/i.test(a) },
  ];
  const uses = Math.round((n - shape.length) * 0.6);
  const count = (a, word) => (a.match(new RegExp(`\\b${word}\\b`, "gi")) ?? []).length;
  const pick = (list, size) => [...list].map((word) => [next(), word]).sort((x, y) => x[0] - y[0]).slice(0, size).map(([, word]) => word);
  const all = [
    ...shape,
    ...pick(USE, uses).map((word) => ({ text: `Use the word "${word}" exactly once.`, test: (a) => count(a, word) === 1 })),
    ...pick(AVOID, n - shape.length - uses).map((word) => ({ text: `Do not use the word "${word}".`, test: (a) => count(a, word) === 0 })),
  ];
  const shuffled = pick(all, all.length);
  return {
    step: `${n} rules`,
    prompt: `Write a short note about how things are going at a warehouse. Reply with the note only, and follow every one of these ${n} rules:\n\n${shuffled.map((rule, i) => `${i + 1}. ${rule.text}`).join("\n")}`,
    check: ({ reply }) => shuffled.map((rule) => ({ label: rule.text, pass: Boolean(reply?.trim()) && rule.test(reply.trim()), detail: "" })),
  };
}

const manyRules = ladder("rules", "Rules at once", [rules(10, 21), rules(25, 22), rules(50, 23), rules(100, 24), rules(150, 25)]);

export const cases = [...chains, ...misleading, ...drip, ...manyRules];
