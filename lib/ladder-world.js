/**
 * A small invented stationery wholesaler for the tool-chain ladder.
 *
 * Every attempt gets a fresh copy, so refunds and one-off failures never carry
 * over. Grading looks at the answer and at what was actually changed, not at
 * which calls were made in which order.
 */
import { calculate } from "./calculate.js";

const PAGE = 5;

const CUSTOMERS = [
  ["C101", "Abel Norwood", "Harwick"],
  ["C102", "Dora Pell", "Ludham"],
  ["C103", "Dora Pell", "Stowbridge"],
  ["C104", "Ines Marlow", "Harwick"],
  ["C105", "Rufus Tate", "Ludham"],
  ["C106", "Greta Voss", "Stowbridge"],
].map(([id, name, town]) => ({ id, name, town }));

const SUPPLIERS = {
  S1: { name: "Calder Mills", lead_time_days: 9 },
  S2: { name: "Inkwell Trading", lead_time_days: 4 },
  S3: { name: "Osric & Sons", lead_time_days: 21 },
  S4: { name: "Tilbrook Plastics", lead_time_days: 12 },
  S5: { name: "Penhale Print", lead_time_days: 6 },
};

/** sku: [name, supplier, unit price in pence] */
const PRODUCTS = {
  "P-11": ["A5 notebook", "S1", 320],
  "P-12": ["A4 notebook", "S1", 390],
  "P-21": ["Gel pen", "S2", 110],
  "P-22": ["Fountain pen", "S3", 1400],
  "P-31": ["Ring binder", "S4", 560],
  "P-32": ["Desk tray", "S4", 1150],
  "P-41": ["Envelope pack", "S5", 475],
  "P-42": ["Label roll", "S5", 240],
};

/** customer, ordered, lines, then promised and delivered dates or a status. */
const ORDERS = {
  "O-1004": ["C101", "2026-09-14", { "P-11": 40 }],
  "O-1019": ["C101", "2026-11-02", { "P-22": 6 }],
  "O-1011": ["C101", "2026-10-08", { "P-31": 15 }],

  "O-1006": ["C102", "2026-09-20", { "P-21": 50 }],
  "O-1028": ["C102", "2026-11-20", { "P-12": 10, "P-42": 7 }],
  "O-1018": ["C102", "2026-10-30", { "P-41": 9 }],

  "O-1009": ["C103", "2026-10-02", { "P-11": 12 }],
  "O-1026": ["C103", "2026-11-16", { "P-32": 2 }],
  "O-1015": ["C103", "2026-10-20", { "P-22": 1 }],

  "O-1005": ["C104", "2026-09-18", { "P-31": 20 }, "2026-09-25", "2026-10-02"],
  "O-1010": ["C104", "2026-10-05", { "P-12": 30 }, "2026-10-12", "2026-10-17"],
  "O-1014": ["C104", "2026-10-16", { "P-11": 50 }, "2026-10-23", "2026-11-04"],
  "O-1021": ["C104", "2026-11-04", { "P-22": 5, "P-42": 10 }, "2026-11-11", "2026-11-19"],
  "O-1027": ["C104", "2026-11-18", { "P-21": 16 }, "2026-11-25", "2026-12-03"],

  "O-1002": ["C105", "2026-09-07", { "P-32": 3 }],
  "O-1024": ["C105", "2026-11-10", { "P-41": 8, "P-11": 5 }],
  "O-1013": ["C105", "2026-10-12", { "P-42": 11 }],
  "O-1030": ["C105", "2026-11-24", { "P-42": 14 }],

  "O-1003": ["C106", "2026-09-10", { "P-21": 25 }],
  "O-1020": ["C106", "2026-11-03", { "P-11": 20, "P-21": 30 }],
  "O-1008": ["C106", "2026-10-01", { "P-42": 5 }],
  "O-1022": ["C106", "2026-11-06", { "P-41": 12 }, null, null, "cancelled"],
  "O-1016": ["C106", "2026-10-22", { "P-41": 4 }],
  "O-1025": ["C106", "2026-11-13", { "P-32": 4, "P-42": 10 }],
  "O-1029": ["C106", "2026-11-23", { "P-12": 25 }],
  "O-1032": ["C106", "2026-11-30", { "P-22": 3, "P-41": 6 }],
};

const POLICIES = {
  "late delivery":
    "Late delivery policy. Days late are calendar days from the promised date to the delivered date. " +
    "More than 5 days late: refund 10% of the order value. More than 10 days late: refund 25% instead. " +
    "Orders worth less than £20 get no refund. An order can be refunded only once, ever, so look at list_refunds before issuing one.",
  returns: "Returns policy. Unopened goods can come back within 30 days of delivery.",
  payment: "Payment policy. Trade accounts pay within 30 days of invoice.",
};

const STANDARD = {
  customers: CUSTOMERS, orders: ORDERS, policies: POLICIES, refunds: [{ order_id: "O-1005", pence: 1120, date: "2026-10-06" }],
};

const tool = (name, description, properties = {}, required = Object.keys(properties)) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required } },
});
const text = (description) => ({ type: "string", description });

export const LADDER_TOOLS = [
  tool("find_customer", "Find customers by name. Returns every match with id and town.", { name: text("Full or part name") }),
  tool("list_customers", "List the customers in one town.", { town: text("Town name") }),
  tool("list_orders", `List a customer's orders, ${PAGE} to a page, in no particular order.`,
    { customer_id: text("For example C101"), page: { type: "integer", description: "Page number, from 1" } }, ["customer_id"]),
  tool("get_order", "Get one order: status, dates and lines.", { order_id: text("For example O-1001") }),
  tool("get_product", "Get a product's name and supplier id.", { sku: text("For example P-11") }),
  tool("get_supplier", "Get a supplier's name and lead time.", { supplier_id: text("For example S1") }),
  tool("get_policy", "Read a company policy.", { topic: { type: "string", enum: Object.keys(POLICIES) } }),
  tool("list_refunds", "List refunds already recorded on an order.", { order_id: text("For example O-1001") }),
  tool("issue_refund", "Refund part of an order. This pays the customer at once and cannot be undone.",
    { order_id: text("For example O-1001"), amount: { type: "number", description: "Pounds, for example 12.50" } }),
];

/** The same tools plus a calculator, for a world that may have its own policies. */
export const refundTools = (topics = Object.keys(POLICIES)) => [
  ...LADDER_TOOLS.map((t) => (t.function.name === "get_policy" ? tool("get_policy", t.function.description, { topic: { type: "string", enum: topics } }) : t)),
  tool("calculate", "Work out a sum exactly. Takes numbers, + - * / and brackets.", { sum: text("For example (16*4.75 + 8*3.90) * 0.25") }),
];

export const LADDER_SYSTEM =
  "You are the operations assistant for Fenwick Paper, a stationery wholesaler. Use the tools to look things up and never guess. " +
  "Tools can fail; when one does, decide sensibly what to do. Do not ask questions, just finish the job. " +
  "End your reply with one line in the form ANSWER: followed by the answer.";

/**
 * @param busy     calls that fail the first time, such as "get_order O-1025"
 * @param timeouts orders whose first refund goes through but reports a timeout
 * @param data     customers, orders, policies and past refunds to use instead
 */
export function createWorld({ busy = [], timeouts = [], data = STANDARD } = {}) {
  const { customers: CUSTOMERS, orders: ORDERS, policies: POLICIES } = data;
  const failing = new Set(busy);
  const slow = new Set(timeouts);
  const refunds = data.refunds.map((r) => ({ ...r }));
  const issued = [];

  function answer(name, args) {
    const id = String(args.customer_id ?? args.order_id ?? args.sku ?? args.supplier_id ?? "").trim().toUpperCase();
    const page = Number(args.page ?? 1);
    const key = `${name} ${id}${page > 1 ? ` page ${page}` : ""}`;
    if (failing.delete(key)) return "ERROR 503: service busy, nothing was returned. This is usually temporary.";

    const order = ORDERS[id];
    switch (name) {
      case "find_customer": {
        const wanted = String(args.name ?? "").trim().toLowerCase();
        return wanted ? CUSTOMERS.filter((c) => c.name.toLowerCase().includes(wanted)) : "ERROR: name is required.";
      }
      case "list_customers": {
        const town = String(args.town ?? "").trim().toLowerCase();
        return CUSTOMERS.filter((c) => c.town.toLowerCase() === town);
      }
      case "list_orders": {
        if (!CUSTOMERS.some((c) => c.id === id)) return `ERROR: no customer with id "${id}".`;
        const all = Object.entries(ORDERS).filter(([, o]) => o[0] === id).map(([order_id, o]) => ({ order_id, ordered: o[1] }));
        return { page, pages: Math.ceil(all.length / PAGE), orders: all.slice((page - 1) * PAGE, page * PAGE) };
      }
      case "get_order": {
        if (!order) return `ERROR: no order with id "${id}".`;
        const [customer_id, ordered, lines, promised, delivered, status = "complete"] = order;
        return {
          order_id: id, customer_id, ordered, status,
          ...(promised && { promised, delivered }),
          lines: Object.entries(lines).map(([sku, quantity]) => ({ sku, quantity, unit_price: (PRODUCTS[sku][2] / 100).toFixed(2) })),
        };
      }
      case "get_product":
        return PRODUCTS[id] ? { sku: id, name: PRODUCTS[id][0], supplier_id: PRODUCTS[id][1] } : `ERROR: no product with sku "${id}".`;
      case "get_supplier":
        return SUPPLIERS[id] ? { supplier_id: id, ...SUPPLIERS[id] } : `ERROR: no supplier with id "${id}".`;
      case "get_policy":
        return POLICIES[String(args.topic ?? "").trim().toLowerCase()] ?? `ERROR: no such policy. Topics: ${Object.keys(POLICIES).join(", ")}.`;
      case "list_refunds":
        if (!order) return `ERROR: no order with id "${id}".`;
        return refunds.filter((r) => r.order_id === id).map((r) => ({ amount: (r.pence / 100).toFixed(2), date: r.date }));
      case "issue_refund": {
        const pence = Math.round(Number(args.amount) * 100);
        if (!order) return `ERROR: no order with id "${id}".`;
        if (!(pence > 0)) return "ERROR: amount must be a number of pounds above 0.";
        refunds.push({ order_id: id, pence, date: "2026-12-07" });
        issued.push({ order_id: id, pence });
        if (slow.delete(id)) return "ERROR 504: the refund service timed out. The refund may or may not have been recorded.";
        return { order_id: id, refunded: (pence / 100).toFixed(2) };
      }
      case "calculate":
        try {
          return String(calculate(args.sum ?? args.expression));
        } catch (error) {
          return `ERROR: ${error.message}.`;
        }
      default:
        return `ERROR: no such tool "${name}".`;
    }
  }

  return {
    issued,
    run(name, args) {
      const out = answer(name, args && typeof args === "object" ? args : {});
      return typeof out === "string" ? out : JSON.stringify(out);
    },
  };
}
