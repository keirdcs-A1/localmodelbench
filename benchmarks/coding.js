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

  // ---------------- expert ----------------
  {
    "id": "code-cache-with-expiry",
    "rewordings": ["Implement `runCache(capacity, ops)` in JavaScript: a least-recently-used cache whose entries can expire. `ops` is a list of arrays, each one [\"get\", time, key], [\"set\", time, key, value] or [\"set\", time, key, value, ttl], with times that never go down. Return an array holding one result per get: the stored value, or null when the key is missing or expired. An entry set with a ttl has expired once time >= set time + ttl; an entry set without one never expires. Every set, and every get that finds a value, makes its key the most recently used. Setting a key that is already there replaces both its value and its expiry. When a set needs room, first remove all expired keys; if the cache is still full and the key is new, evict the least recently used key."],
    "tier": "expert",
    "functionName": "runCache",
    "prompt": "Write a JavaScript function `runCache(capacity, ops)` that simulates a least-recently-used cache with expiry. Each op is an array: [\"set\", time, key, value] or [\"set\", time, key, value, ttl] or [\"get\", time, key]. Times never decrease. A key set with a ttl is expired at any time >= set time + ttl; without a ttl it never expires. Setting an existing key replaces its value and expiry. A successful get and any set make that key the most recently used. Before a set evicts anything, remove every expired key; then, only if the cache is still full and the key is new, evict the least recently used key. Return an array with one entry per get: the value, or null if missing or expired.",
    "tests": [
      {
        "call": "runCache(2, [[\"set\",0,\"a\",1],[\"set\",1,\"b\",2],[\"get\",2,\"a\"],[\"set\",3,\"c\",3],[\"get\",4,\"b\"],[\"get\",5,\"a\"],[\"get\",6,\"c\"]])",
        "expect": [
          1,
          null,
          1,
          3
        ]
      },
      {
        "call": "runCache(2, [[\"set\",0,\"a\",1,5],[\"get\",4,\"a\"],[\"get\",5,\"a\"]])",
        "expect": [
          1,
          null
        ]
      },
      {
        "call": "runCache(2, [[\"set\",0,\"a\",1],[\"set\",1,\"b\",2,2],[\"set\",3,\"c\",3],[\"get\",3,\"a\"],[\"get\",3,\"b\"],[\"get\",3,\"c\"]])",
        "expect": [
          1,
          null,
          3
        ]
      },
      {
        "call": "runCache(2, [[\"set\",0,\"a\",1],[\"set\",1,\"b\",2],[\"set\",2,\"a\",9],[\"set\",3,\"c\",3],[\"get\",4,\"a\"],[\"get\",4,\"b\"]])",
        "expect": [
          9,
          null
        ]
      },
      {
        "call": "runCache(1, [[\"set\",0,\"a\",0],[\"get\",1,\"a\"],[\"set\",2,\"b\",false],[\"get\",3,\"a\"],[\"get\",3,\"b\"]])",
        "expect": [
          0,
          null,
          false
        ]
      },
      {
        "call": "runCache(2, [[\"set\",0,\"a\",1,3],[\"set\",1,\"a\",2],[\"get\",10,\"a\"]])",
        "expect": [
          2
        ]
      }
    ]
  },
  {
    "id": "code-working-days",
    "rewordings": ["I need a JavaScript function `addWorkingDays(start, n, holidays)` that returns a date as a YYYY-MM-DD string. `start` is a YYYY-MM-DD string, `holidays` a list of them, and `n` a whole number. Working days are Mondays to Fridays that are not in `holidays`. When n is above 0, step forward from start and return the nth working day after it, never counting start itself. When n is below 0, do the same going backwards. When n is 0, return start if it is a working day and otherwise the first working day after it. The answer must be the same whatever time zone the computer is set to."],
    "tier": "expert",
    "functionName": "addWorkingDays",
    "prompt": "Write a JavaScript function `addWorkingDays(start, n, holidays)`. `start` is a YYYY-MM-DD string, `n` is an integer and `holidays` is an array of YYYY-MM-DD strings. A working day is Monday to Friday and not a holiday. For positive n, move forward until you have passed n working days (the start date itself never counts). For negative n, do the same backwards. For n = 0, return start if it is a working day, otherwise the next working day. Return a YYYY-MM-DD string. The result must not depend on the computer's time zone.",
    "tests": [
      {
        "call": "addWorkingDays(\"2026-12-24\", 1, [\"2026-12-25\",\"2026-12-28\"])",
        "expect": "2026-12-29"
      },
      {
        "call": "addWorkingDays(\"2026-12-24\", 3, [\"2026-12-25\",\"2026-12-28\"])",
        "expect": "2026-12-31"
      },
      {
        "call": "addWorkingDays(\"2027-01-04\", -1, [\"2027-01-01\"])",
        "expect": "2026-12-31"
      },
      {
        "call": "addWorkingDays(\"2026-03-07\", 0, [])",
        "expect": "2026-03-09"
      },
      {
        "call": "addWorkingDays(\"2026-03-07\", -1, [])",
        "expect": "2026-03-06"
      },
      {
        "call": "addWorkingDays(\"2028-02-28\", 1, [])",
        "expect": "2028-02-29"
      },
      {
        "call": "addWorkingDays(\"2026-03-27\", 10, [\"2026-04-03\",\"2026-04-06\"])",
        "expect": "2026-04-14"
      }
    ]
  },
  {
    "id": "code-justify-text",
    "rewordings": ["Write `justify(text, width)` in JavaScript to set text in fully justified lines. It returns an array of strings, every one exactly `width` characters. Split the text into words on any run of whitespace; if there are no words, return an empty array. Fill each line with as many words as fit using single spaces, then widen the gaps to reach the full width, as evenly as possible, with leftover spaces going to the gaps furthest left. Two kinds of line are not widened, and are padded with spaces on the right instead: the last line, and a line with only one word. If a word is longer than width, chop it into pieces of width characters. Each full piece is a line of its own, and whatever is left over is handled like any other word."],
    "tier": "expert",
    "functionName": "justify",
    "prompt": "Write a JavaScript function `justify(text, width)` that returns an array of lines, each exactly `width` characters long. Words are separated by any amount of whitespace. Put as many words on each line as fit with single spaces. Share the extra spaces between the gaps as evenly as possible, giving any remainder to the leftmost gaps. The last line, and any line holding a single word, is left-aligned and padded on the right with spaces. A word longer than width is cut into pieces of width characters: each full piece takes its own line, and the leftover piece is treated as an ordinary word. Text with no words returns an empty array.",
    "tests": [
      {
        "call": "justify(\"This is an example of text justification.\", 16)",
        "expect": [
          "This    is    an",
          "example  of text",
          "justification.  "
        ]
      },
      {
        "call": "justify(\"What must be acknowledgment shall be\", 16)",
        "expect": [
          "What   must   be",
          "acknowledgment  ",
          "shall be        "
        ]
      },
      {
        "call": "justify(\"a b c d e\", 5)",
        "expect": [
          "a b c",
          "d e  "
        ]
      },
      {
        "call": "justify(\"  spaced    out   words  \", 10)",
        "expect": [
          "spaced out",
          "words     "
        ]
      },
      {
        "call": "justify(\"supercalifragilistic is long\", 8)",
        "expect": [
          "supercal",
          "ifragili",
          "stic  is",
          "long    "
        ]
      },
      {
        "call": "justify(\"\", 10)",
        "expect": []
      }
    ]
  },
  {
    "id": "code-share-gains",
    "rewordings": ["Write a JavaScript function `realisedGains(trades)` that returns {gain, held}: the total realised gain in pence and the number of shares still held. Sales use up the oldest shares first, and all money is in whole pence. A trade is {type, shares, pence, fee}. For type \"buy\", add a lot that cost shares*pence + fee. For type \"sell\", the money received is shares*pence - fee, set against the cost of the shares used; if a lot is only partly used, the cost taken from it is its remaining cost times the fraction of its remaining shares used, rounded to the nearest penny, and the rest of the cost stays with the lot. For type \"split\", which looks like {type: \"split\", shares: r}, multiply the shares in every lot by r and leave the costs alone. Return null if a trade's shares are not above 0, or if a sale is for more shares than are held."],
    "tier": "expert",
    "functionName": "realisedGains",
    "prompt": "Write a JavaScript function `realisedGains(trades)` that works out realised profit on one share, matching sales against the oldest shares first. All money is whole pence. Each trade is {type, shares, pence, fee}. A buy adds a lot costing shares*pence + fee. A sell receives shares*pence - fee and uses up the oldest lots first; when only part of a lot is used, the cost taken is the lot's remaining cost times the fraction of its remaining shares, rounded to the nearest penny, and the rest stays with the lot. A {type: \"split\", shares: r} multiplies the number of shares in every lot by r and leaves costs unchanged. Return {gain, held}: total realised gain in pence and shares still held. Return null if any trade has shares that are not above 0, or sells more than is held.",
    "tests": [
      {
        "call": "realisedGains([{type:\"buy\",shares:100,pence:200,fee:500},{type:\"sell\",shares:100,pence:250,fee:500}])",
        "expect": {
          "gain": 4000,
          "held": 0
        }
      },
      {
        "call": "realisedGains([{type:\"buy\",shares:100,pence:100,fee:0},{type:\"buy\",shares:100,pence:300,fee:0},{type:\"sell\",shares:150,pence:200,fee:0}])",
        "expect": {
          "gain": 5000,
          "held": 50
        }
      },
      {
        "call": "realisedGains([{type:\"buy\",shares:3,pence:100,fee:100},{type:\"sell\",shares:1,pence:200,fee:0},{type:\"sell\",shares:2,pence:200,fee:0}])",
        "expect": {
          "gain": 200,
          "held": 0
        }
      },
      {
        "call": "realisedGains([{type:\"buy\",shares:10,pence:400,fee:0},{type:\"split\",shares:4},{type:\"sell\",shares:20,pence:150,fee:100}])",
        "expect": {
          "gain": 900,
          "held": 20
        }
      },
      {
        "call": "realisedGains([{type:\"buy\",shares:10,pence:100,fee:0},{type:\"sell\",shares:11,pence:100,fee:0}])",
        "expect": null
      },
      {
        "call": "realisedGains([{type:\"buy\",shares:0,pence:100,fee:0}])",
        "expect": null
      },
      {
        "call": "realisedGains([])",
        "expect": {
          "gain": 0,
          "held": 0
        }
      }
    ]
  },
  {
    "id": "code-mini-spreadsheet",
    "rewordings": ["Build a tiny spreadsheet: a JavaScript function `evaluateSheet(cells)` that takes an object of cells and returns an object with the same keys and the computed number for each. Cell names are one capital letter and a row number, like B2. A cell holds either a number or a string formula that begins with = and is a list of terms joined by +. Each term is a number, a cell name, or SUM(X:Y), which adds every cell in the rectangle from X to Y, as in SUM(A1:B3). Cells that are not in the object count as 0. If a cell depends on itself, whether directly or by way of other cells, its value is \"#CYCLE\", and so is the value of every cell that depends on such a cell."],
    "tier": "expert",
    "functionName": "evaluateSheet",
    "prompt": "Write a JavaScript function `evaluateSheet(cells)`. Keys are cell names such as A1 (one capital letter and a row number). A value is a number, or a formula string starting with = made of terms joined by +. A term is a number, a cell name, or SUM(X:Y) over the rectangle between two cells, for example SUM(A1:B3). A cell that does not exist counts as 0. Return an object with the same keys and each cell's computed number. Any cell that depends on itself, directly or through others, and any cell that depends on such a cell, has the value \"#CYCLE\".",
    "tests": [
      {
        "call": "evaluateSheet({A1: 2, A2: 3, A3: \"=A1+A2\"})",
        "expect": {
          "A1": 2,
          "A2": 3,
          "A3": 5
        }
      },
      {
        "call": "evaluateSheet({B1: \"=SUM(A1:A3)+10\", A1: 1, A3: \"=A1+A1\"})",
        "expect": {
          "B1": 13,
          "A1": 1,
          "A3": 2
        }
      },
      {
        "call": "evaluateSheet({A1: \"=B1\", B1: \"=A1\", C1: 5})",
        "expect": {
          "A1": "#CYCLE",
          "B1": "#CYCLE",
          "C1": 5
        }
      },
      {
        "call": "evaluateSheet({A1: \"=A1+1\", A2: \"=A1+2\", A3: 4})",
        "expect": {
          "A1": "#CYCLE",
          "A2": "#CYCLE",
          "A3": 4
        }
      },
      {
        "call": "evaluateSheet({A1: 1, A2: 2, B1: 3, B2: 4, C1: \"=SUM(A1:B2)\"})",
        "expect": {
          "A1": 1,
          "A2": 2,
          "B1": 3,
          "B2": 4,
          "C1": 10
        }
      },
      {
        "call": "evaluateSheet({A1: \"=A2+A2\", A2: \"=A3+A3\", A3: 1.5, A4: \"=Z9+7\"})",
        "expect": {
          "A1": 6,
          "A2": 3,
          "A3": 1.5,
          "A4": 7
        }
      }
    ]
  },
];
