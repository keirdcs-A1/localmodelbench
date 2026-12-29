/**
 * Coding battery. Scored by actually running the model's code against unit
 * tests in a separate process. No opinion involved: a test passes or it does not.
 *
 * Every task is a single pure JavaScript function so the code can be executed
 * safely without imports, filesystem or network access.
 */
export const battery = "coding";

export const cases = [
  // ---------------- easy ----------------
  {
    id: "code-fizzbuzz",
    tier: "easy",
    functionName: "fizzbuzz",
    prompt:
      "Write a JavaScript function `fizzbuzz(n)` that returns an array of length n. " +
      "For each number from 1 to n: return the string 'Fizz' if divisible by 3, 'Buzz' if divisible by 5, " +
      "'FizzBuzz' if divisible by both, otherwise the number itself as a number (not a string).",
    tests: [
      { call: "fizzbuzz(5)", expect: [1, 2, "Fizz", 4, "Buzz"] },
      { call: "fizzbuzz(15).slice(-1)", expect: ["FizzBuzz"] },
      { call: "fizzbuzz(0)", expect: [] },
    ],
  },
  {
    id: "code-titlecase",
    tier: "easy",
    functionName: "titleCase",
    prompt:
      "Write a JavaScript function `titleCase(str)` that capitalises the first letter of every word and " +
      "lowercases the rest. Words are separated by single spaces. An empty string returns an empty string.",
    tests: [
      { call: "titleCase('hello world')", expect: "Hello World" },
      { call: "titleCase('tHE quICK brown FOX')", expect: "The Quick Brown Fox" },
      { call: "titleCase('')", expect: "" },
    ],
  },
  {
    id: "code-group-by",
    tier: "easy",
    functionName: "groupBy",
    prompt:
      "Write a JavaScript function `groupBy(items, keyFn)` that groups an array of items into a plain object. " +
      "keyFn is a function returning the group key for an item. Preserve the original order within each group. " +
      "An empty array returns an empty object.",
    tests: [
      { call: "groupBy([1,2,3,4], n => n % 2 === 0 ? 'even' : 'odd')", expect: { odd: [1, 3], even: [2, 4] } },
      { call: "groupBy([], x => x)", expect: {} },
      { call: "groupBy(['apple','avocado','banana'], s => s[0])", expect: { a: ["apple", "avocado"], b: ["banana"] } },
    ],
  },

  // ---------------- medium ----------------
  {
    id: "code-parse-duration",
    tier: "medium",
    functionName: "parseDuration",
    prompt:
      "Write a JavaScript function `parseDuration(str)` that parses a duration string like '1h30m', '45m', " +
      "'2h', '90s' or '1h2m3s' and returns the total number of seconds as a number. " +
      "Units are h (hours), m (minutes), s (seconds) and may appear in any combination but always in that order. " +
      "Return null for anything it cannot parse, including an empty string.",
    tests: [
      { call: "parseDuration('1h30m')", expect: 5400 },
      { call: "parseDuration('45m')", expect: 2700 },
      { call: "parseDuration('1h2m3s')", expect: 3723 },
      { call: "parseDuration('90s')", expect: 90 },
      { call: "parseDuration('')", expect: null },
      { call: "parseDuration('banana')", expect: null },
    ],
  },
  {
    id: "code-debounce-logic",
    tier: "easy",
    functionName: "compressRanges",
    prompt:
      "Write a JavaScript function `compressRanges(numbers)` that takes a sorted array of unique integers and " +
      "returns a compact string. Runs of three or more consecutive numbers become 'start-end'; anything else is " +
      "listed individually. Items are joined with a comma and no spaces. " +
      "For example [1,2,3,5,7,8,9,10] becomes '1-3,5,7-10'. An empty array returns an empty string.",
    tests: [
      { call: "compressRanges([1,2,3,5,7,8,9,10])", expect: "1-3,5,7-10" },
      { call: "compressRanges([1,2,4,5])", expect: "1,2,4,5" },
      { call: "compressRanges([])", expect: "" },
      { call: "compressRanges([9])", expect: "9" },
      { call: "compressRanges([-3,-2,-1,4])", expect: "-3--1,4" },
    ],
  },
  {
    id: "code-merge-intervals",
    tier: "easy",
    functionName: "mergeIntervals",
    prompt:
      "Write a JavaScript function `mergeIntervals(intervals)` that takes an array of [start, end] number pairs " +
      "and merges any that overlap or touch. Return the merged intervals sorted by start. " +
      "For example [[1,3],[2,6],[8,10]] becomes [[1,6],[8,10]]. An empty array returns an empty array.",
    tests: [
      { call: "mergeIntervals([[1,3],[2,6],[8,10]])", expect: [[1, 6], [8, 10]] },
      { call: "mergeIntervals([[5,6],[1,2]])", expect: [[1, 2], [5, 6]] },
      { call: "mergeIntervals([[1,4],[4,5]])", expect: [[1, 5]] },
      { call: "mergeIntervals([])", expect: [] },
      { call: "mergeIntervals([[8,10],[2,6],[1,3],[15,18]])", expect: [[1, 6], [8, 10], [15, 18]] },
    ],
  },

  // ---------------- hard ----------------
  {
    id: "code-tokenise-csv",
    tier: "hard",
    functionName: "parseCsvLine",
    prompt:
      "Write a JavaScript function `parseCsvLine(line)` that splits a single CSV line into an array of field strings. " +
      "It must handle quoted fields containing commas, escaped double quotes inside quoted fields (written as two " +
      "double quotes), and empty fields. Surrounding quotes are stripped from the returned values. " +
      'For example: a,"b,c",,"d""e" returns ["a", "b,c", "", "d\\"e"].',
    tests: [
      { call: "parseCsvLine('a,b,c')", expect: ["a", "b", "c"] },
      { call: `parseCsvLine('a,"b,c",,"d""e"')`, expect: ["a", "b,c", "", 'd"e'] },
      { call: "parseCsvLine('')", expect: [""] },
      { call: `parseCsvLine('"just one"')`, expect: ["just one"] },
    ],
  },
  {
    id: "code-deep-equal",
    tier: "hard",
    functionName: "deepEqual",
    prompt:
      "Write a JavaScript function `deepEqual(a, b)` returning true if two values are deeply equal. " +
      "Handle primitives, arrays, plain objects, null, and NaN (NaN should equal NaN). " +
      "Objects with different key counts are not equal. Arrays and objects are never equal to each other.",
    tests: [
      { call: "deepEqual({a:1,b:[1,2]}, {b:[1,2],a:1})", expect: true },
      { call: "deepEqual([1,2], {0:1,1:2})", expect: false },
      { call: "deepEqual(NaN, NaN)", expect: true },
      { call: "deepEqual({a:1}, {a:1,b:2})", expect: false },
      { call: "deepEqual(null, undefined)", expect: false },
    ],
  },
  {
    id: "code-topological-sort",
    tier: "hard",
    functionName: "resolveDependencies",
    prompt:
      "Write a JavaScript function `resolveDependencies(graph)` that performs topological sorting on a dependency " +
      "graph. `graph` is a plain object where each key is a package name and its value is an array of package names it " +
      "directly depends on. Return an array of package names in valid installation order (dependencies before dependents). " +
      "If the graph contains a cyclic dependency, return null. For independent packages with equal depth, order by package name alphabetically.",
    tests: [
      {
        call: "resolveDependencies({ a: ['b', 'c'], b: ['d'], c: ['d'], d: [] })",
        expect: ["d", "b", "c", "a"],
      },
      {
        call: "resolveDependencies({ a: ['b'], b: ['a'] })",
        expect: null,
      },
      {
        call: "resolveDependencies({ x: [], y: [], z: [] })",
        expect: ["x", "y", "z"],
      },
      {
        call: "resolveDependencies({ core: [], ui: ['core'], cli: ['core', 'ui'], test: ['cli'] })",
        expect: ["core", "ui", "cli", "test"],
      },
      {
        call: "resolveDependencies({})",
        expect: [],
      },
    ],
  },

  // ---------------- harder cases, added December 2026 ----------------
  {
    "id": "code-split-pence",
    "tier": "medium",
    "functionName": "splitPence",
    "prompt": "Write a JavaScript function `splitPence(total, weights)` that shares a whole number of pence between people. `weights` is an array of non-negative numbers. Each person first gets their exact share rounded towards zero to whole pence. The pence left over go one each to the people whose exact shares had the largest remainders; on a tie, the lower index goes first. The result must always add up to `total`. If `total` is negative, split the positive amount by the same rules and make every share negative (use 0, never -0). Return null if `weights` is empty, contains a negative number, or adds up to 0.",
    "tests": [
      {
        "call": "splitPence(100, [1,1,1])",
        "expect": [
          34,
          33,
          33
        ]
      },
      {
        "call": "splitPence(5, [3,3,1])",
        "expect": [
          2,
          2,
          1
        ]
      },
      {
        "call": "splitPence(1000, [1,2,4])",
        "expect": [
          143,
          286,
          571
        ]
      },
      {
        "call": "splitPence(-100, [1,1,1])",
        "expect": [
          -34,
          -33,
          -33
        ]
      },
      {
        "call": "splitPence(2, [1,1,1,1])",
        "expect": [
          1,
          1,
          0,
          0
        ]
      },
      {
        "call": "splitPence(10, [0,5,0])",
        "expect": [
          0,
          10,
          0
        ]
      },
      {
        "call": "splitPence(10, [])",
        "expect": null
      },
      {
        "call": "splitPence(10, [0,0])",
        "expect": null
      },
      {
        "call": "splitPence(10, [5,-1])",
        "expect": null
      }
    ]
  },
  {
    "id": "code-evaluate",
    "tier": "hard",
    "functionName": "evaluate",
    "prompt": "Write a JavaScript function `evaluate(expr)` that works out an arithmetic expression given as a string and returns a number. Support decimal numbers, + - * / ^, brackets, spaces anywhere between tokens, and unary minus. Rules: ^ is right-associative and binds tighter than unary minus, so -2^2 is -4 and 2^3^2 is 512; an exponent may itself start with a minus, so 2^-1 is 0.5; * and / bind tighter than + and -, and equal operators work left to right. Return null for anything malformed (including an empty string, unbalanced brackets, two numbers in a row, or a missing operand) and for division by zero. Do not use eval or the Function constructor.",
    "tests": [
      {
        "call": "evaluate('2 + 3 * 4')",
        "expect": 14
      },
      {
        "call": "evaluate('-2^2')",
        "expect": -4
      },
      {
        "call": "evaluate('2^3^2')",
        "expect": 512
      },
      {
        "call": "evaluate('2^-1')",
        "expect": 0.5
      },
      {
        "call": "evaluate('8 / 4 / 2')",
        "expect": 1
      },
      {
        "call": "evaluate('2 - -3')",
        "expect": 5
      },
      {
        "call": "evaluate('(1 + 2) * -(4 - 1)')",
        "expect": -9
      },
      {
        "call": "evaluate('1 2')",
        "expect": null
      },
      {
        "call": "evaluate('(1 + 2')",
        "expect": null
      },
      {
        "call": "evaluate('3 +')",
        "expect": null
      },
      {
        "call": "evaluate('4 / (2 - 2)')",
        "expect": null
      },
      {
        "call": "evaluate('')",
        "expect": null
      }
    ]
  },
];
