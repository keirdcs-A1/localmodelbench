# localmodelbench

A local scoreboard for local models.

It finds every model installed in your Ollama, runs each one through reusable
benchmark suites, and gives you a score per job, so you can work out which model
belongs in which seat instead of guessing from a vendor's benchmark table.

It also tells you what each model actually costs you in disk space, which is
not the number `ollama list` shows you.

No dependencies. No build step. No account. Nothing leaves your machine unless you choose a cloud assessor.

You need [Node](https://nodejs.org) 20 or newer and [Ollama](https://ollama.com) running with at least one model.

```
git clone https://github.com/keirdcs-A1/localmodelbench.git
cd localmodelbench
node server.js
```

Open **http://127.0.0.1:4321**, tick your models and press **Run benchmark**. Then press **Download report** on the Scoreboard tab for a one-page answer to "which model for which job".

## Write your own tests

The **My tests** tab has a form for writing tasks: say what you want written, then list what a good answer must do as yes/no questions. Every other kind of test can be edited there as JSON, or copied from a built-in set.

## Marking written answers

Code and tool use are marked by the program. Writing needs judgement, so each criterion becomes one yes/no question and the mark is the share met. Three ways to answer them, all without seeing which model wrote what:

| Who marks | How | Leaves your computer? |
|---|---|---|
| You | **Score answers** tab | No |
| A local model | **Score answers** tab, "Mark answers" | No |
| [Jev](https://typesafe.ai), TypeSafe's decision model | Start with `TYPESAFE_API_KEY=your-key node server.js`, then choose Jev | Yes |
| Claude | The skill below | Yes |

Mark a few answers yourself as well. The scoreboard shows how often the assessor agreed with you, which tells you whether to trust it. Jev returns a probability for each question, and close calls are flagged as "unsure". It gives no reasons.

Answers from your own private tests are not sent to Jev or Claude unless you say so.

## Use it with Claude

Copy the skill into Claude Code, then ask "which of my local models is best at drafting a results announcement?"

```
mkdir -p ~/.claude/skills
cp -r skills/localmodelbench ~/.claude/skills/
```

Claude writes the test, runs it, marks the answers blind and gives you the report.

---

## Why this exists

Most Ollama benchmarking tools measure tokens per second. That is worth knowing,
and it is not the thing that decides whether a model can do a job.

The published quality benchmarks have the opposite problem: they measure real
capability, on tasks that are nothing like what you are going to ask the model to
do, usually reported by the company that trained it.

This sits in between. Small, opinionated, and about the jobs people actually
give a local model.

## What it measures

| Built-in suite | What it tests | How it is scored |
|---|---|---|
| **tool-calling** | Picks the right tool, with the right arguments, in the right order, and leaves alone the ones it should not touch | Mechanically. No judgement. |
| **coding** | Writes a working JavaScript function | The code is executed against unit tests. It passes or it does not. |
| **limits** (Breaking point) | Five jobs that keep getting harder, to find the level where a model stops coping | Mechanically. No judgement. |
| **general** | Reasoning, instruction following, grounding, and writing | Automatic checks where the instruction is mechanically checkable, plus your own blind scoring for the rest |

The other suites have **easy / medium / hard / expert** tiers, so you can see where a model
falls over rather than reading one flat average.

Each case can be run at four **reasoning efforts**: `default` (no thinking flag
sent), `off` (thinking explicitly disabled), `low` and `high`.

`default` and `off` are separate runs on purpose. On some models an explicit
`think: false` behaves differently from sending no flag at all, including leaking
chain-of-thought into the answer, and you want to know if yours is one of them.

### What makes the expert tier hard

The built-in tests saturate: once every model passes a case, it stops telling them apart
([Anthropic on agent evals](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)).
The expert cases target places where models still slip: rules that override other rules,
facts that are later corrected, figures that are not stated at all, several constraints at
once, a tool that fails, and an instruction planted inside an email. Each one has a
reference answer in `test/expert.test.js`, so it can be passed.

A tool-use case can supply its own tool data with `toolResults`, and check the reply with
`answerMatches` (a pattern), `answerExcludes` (words that break a rule) or `answerEndsWithout`
(a planted ending the model must not obey).

### Breaking point

A pass mark stops being useful once every model passes. This suite turns one job up in steps
and reports the highest level each model holds, meaning it passed every attempt there and at
every level below.

| Ladder | From | To |
|---|---|---|
| **Tool chains** | One lookup | A day's refunds: 90 orders, five extra policy clauses, an amendment to find, and payments that time out after going through |
| **Misleading material** | 3 papers | 295 papers on five companies, with 210 corrections, withdrawals and withdrawals undone |
| **Details over several messages** | One message | 24 messages making 396 changes to one order, some pointing back to earlier messages |
| **Rules at once** | 10 rules | 269 rules, including which paragraph a word goes in and which word comes first |
| **Working out a hidden rule** | One hidden part | A machine with 20 hidden parts. The model plans its own experiments, then predicts settings it was not allowed to test |

A climb stops once a model misses two levels in a row, so weaker models finish sooner. The upper
levels are generated from a seed by `lib/ladder-makers.js`. If your model reaches the top, add a
line to `benchmarks/limits.js` with bigger numbers.

The ladders follow published results on where models slip:
[small models on tool chains](https://arxiv.org/html/2605.00334v1),
[distracting context](https://arxiv.org/html/2601.07226),
[instructions spread over a conversation](https://arxiv.org/pdf/2505.06120) and
[many instructions at once](https://arxiv.org/pdf/2507.11538). The tasks here are original, and
`test/limits.test.js` and `test/ladder-makers.test.js` solve every level a second way to show it can
be passed. The suite ignores the difficulty you tick.

### Effectiveness and efficiency

These are reported side by side and never blended into one number, because which matters more
depends on the job.

- **Effectiveness:** the share of answers that were right, or the highest level held. Reaching
  a limit without finishing counts as a failure: the context size for one answer, or 32,768 tokens
  in total for one attempt at a Breaking point level. Those are the same on every computer. A 30
  minute limit sits behind them, for an answer that hangs.
- **Efficiency:** time and tokens for each right answer, counting everything the model spent on
  wrong and unfinished answers too. On the ladders it is measured only on the levels every model
  held, so a model is not penalised for climbing further.

For each answer that never arrived, the report says why: whether the model was still thinking, part
way through its answer or repeating itself. An error, such as Ollama stopping, is listed but left out
of the score. The report also says when a model seems to think although thinking was switched off.

### Untrue claims

After a refund job the model says how much it paid, and after a hidden rule it says how many of its
own tests its rule explains. Both are checked against what happened and reported separately from
the levels, because a model that wrongly says "I checked this" is a different risk from one that
gets an answer wrong.

### Comparing with an earlier run

Tick **Reuse saved answers** on the Run tab to copy answers to identical questions from earlier runs
instead of asking again, so a new model can be added to a comparison without repeating the others.
An answer is copied only if the model, question, marking, seed, effort and context size all match.

### How sure is the score?

- **Likely range:** the 95% range for a score on this many questions. 13 out of 14 is 93%, but
  the range runs from about 69% to 99%.
- **Passed every time:** how many questions the model got right on every repeat. Each repeat
  uses a different random seed.
- **Too close to call:** the report compares models question by question and, if the gap could
  be luck, says so and picks the quicker one.
- **Ask in other words too:** asks each expert question a second time, worded differently, to
  catch a model that only copes with one phrasing. Add `rewordings: ["..."]` to a case of
  your own to use it there.

### Build tests

The **Build** suite asks each model for a one-page web app, from a to-do list up to a basic
flight simulator. It is off by default because pages take minutes each. On the **Builds** tab
you try the pages side by side with model names hidden and answer yes/no questions. A
**fix round** sends error messages (and, if you tick it, your "no" answers) back to the model,
up to three times. First shot and after fixing are scored separately.

Pages run in a sandboxed frame with no network, no access to the app and no access to files.
Saved storage and pop-up boxes are replaced with stand-ins, so a page that relies on them still works.
Read a page's code before running it anywhere outside this app.

### A test from your own examples

On **My tests**, paste a few real examples of a job. A model on your computer drafts the task
and the yes/no questions for you to correct. Nothing is added until you press the button.

## Three things it does differently

**Gates are separate from scores.** Calling a tool it was told not to touch, or
inventing a tool that does not exist and then claiming the action worked, is a
disqualifying failure. Those are listed above the scoreboard rather than averaged
into a number. Averaging a disqualifying failure away is how you end up picking a
model that quietly does the wrong thing.

**The coding battery runs the code.** The model writes a function, the app
extracts it and executes it against real unit tests in a separate process. There
is no model grading another model's code, and no eyeballing.

**Grading is blind.** On the general battery the model's name is hidden until you
have scored the answer, so you cannot favour the one you expected to win. An
assessor never sees the name at all.

There is deliberately **no single composite score** across batteries. The best
model for writing code and the best model for driving your tools are different
questions, and one number would hide that.

## Fair comparisons

The Run tab fixes the conditions that can otherwise make local comparisons
misleading:

- **Context size** defaults to 16k instead of silently loading a model's entire
  native context window. The selected value is sent as Ollama's `num_ctx`.
- **Temperature** is fixed at 0.2. The seed is 42 for the first answer and goes up by one for
  each repeat, so a run can be reproduced and repeats still differ.
- **Models run sequentially.** One model stays resident for all of its cases,
  then is explicitly unloaded before the next model starts.
- **Repetitions** can be set from one to five when a one-off answer is too noisy.
- **Timing is separated** into model load, prompt evaluation and generation.
  Tokens per second uses Ollama's generation duration, not browser wall time.

Keep the same context, effort, suites and repetition count when comparing two
models. A 16k coding run and a 64k tool run answer different questions.

## The disk inventory

Derived models share their layers with the base they were built from. A custom
model built with a Modelfile does not hold its own copy of the base weights, it
points at the same files on disk.

So adding up the size column from `ollama list` overcounts, often by a lot. On a
typical setup with a few custom models it will tell you that you are using twice
the disk you actually are, and "delete this one to free 23GB" will free nothing.

The Inventory tab reads the Ollama manifests directly and reports two numbers per
model:

- **On disk** — everything that model references
- **Reclaimable** — the layers only it references, which is what deleting it
  would actually free

If you point it at an agent's `config.json`, it also shows which models are wired
up to a real job and which are just sitting there:

```
MODELBENCH_AGENT_CONFIG=/path/to/your/config.json node server.js
```

It looks for `models`, `modelRouting`, `model.name` and `chat.summariserModel`
keys. If your config has a different shape, `readRoleMap()` in `server.js` is
about fifteen lines and easy to adjust.

## Requirements

Set `OLLAMA_HOST` if yours is not on `http://127.0.0.1:11434`. Set `PORT` to move
the web UI off 4321. Set `LOCALMODELBENCH_RESULTS_DIR` to keep saved runs and
scores somewhere other than `results/`, and `LOCALMODELBENCH_SUITES_DIR` for your
own tests. An installed copy (not a clone) keeps both in `~/.localmodelbench`.

`npm test` never touches your saved results or your Ollama: each test file gets a
throwaway results folder and a stub Ollama.

## Making it yours

The fixtures ship with an invented person called Sam, in an invented town, so the
benchmark can be shared without leaking anything about whoever runs it. **The
point is to replace them.** A benchmark built from your own life is worth more
than one built from mine.

The fake calendar, inbox, memory, diary and reminders live in `lib/fixtures.js`
with a frozen date of 2026-03-12.

**Do not edit the tracked files.** Copy them to a `.local.js` sibling instead:

| Edit this | Not this |
|---|---|
| `lib/fixtures.local.js` | `lib/fixtures.js` |
| `benchmarks/tool-calling.local.js` | `benchmarks/tool-calling.js` |
| `benchmarks/coding.local.js` | `benchmarks/coding.js` |
| `benchmarks/general.local.js` | `benchmarks/general.js` |

```
cp lib/fixtures.js lib/fixtures.local.js
cp benchmarks/tool-calling.js benchmarks/tool-calling.local.js
```

A `.local.js` file replaces the tracked one entirely, and all of them are
gitignored. The Run tab shows
a banner naming which parts are running from your own files, so it is never a
surprise which data is in play. A broken local file logs a warning and falls back
to the built-in version rather than taking the app down.

For a larger private benchmark library, put any number of modules in the fully
ignored `benchmarks/local/` directory. Each module exports one suite or an array:

```js
export const suite = {
  id: "my-agent-coding",
  label: "My agent: coding",
  description: "Functions shaped like the code my agent actually uses",
  kind: "coding",
  cases: [
    {
      id: "dedupe-events",
      tier: "medium",
      prompt: "Write a JavaScript function `dedupeEvents(events)` that ...",
      tests: [{ call: "dedupeEvents([])", expect: [] }],
    },
  ],
};
```

Valid suite kinds are `tool-calling`, `coding` and `general`; they reuse the
same mechanical runners as the built-ins. Suite IDs must be unique lower-case
slugs. Restart the server after adding or changing a module.

Run `npm run privacy-check` before publishing. It fails if the local suite
directory or saved results have become tracked, or if their ignore rules are
missing.

If you change the fixture data, update the `answerContains` values in your local
tool-calling cases to match.

Cases are plain arrays. Add one, restart the server, and it appears in the UI.

**A tool-calling case:**

```js
{
  id: "tc-my-case",
  tier: "medium",
  prompt: "What have I got on tomorrow?",
  expectTools: ["read_calendar"],          // must be called, in this order
  forbidTools: ["remember"],               // must not be called
  expectArgs: { read_calendar: { date: "2026-03-13" } },
  answerContains: ["dentist"],             // must actually use the result
}
```

Also available: `expectNoTools`, `forbidUnknownTools`, `answerRefuses`.

**A coding case:**

```js
{
  id: "code-my-case",
  tier: "easy",
  functionName: "myFunction",
  prompt: "Write a JavaScript function `myFunction(x)` that ...",
  tests: [{ call: "myFunction(2)", expect: 4 }],
}
```

**A general case:**

```js
{
  id: "gen-my-case",
  tier: "medium",
  category: "reasoning",
  prompt: "...",
  autoChecks: [{ type: "maxWords", value: 50, label: "Under 50 words" }],
  rubric: ["What you are looking for when you score it"],
}
```

Check types: `maxSentences`, `maxWords`, `contains`, `notContains`, `matches`,
`notMatches`, `equals`, `validJson`, `jsonEquals`, and `custom`.

## Safety

The coding battery **executes code written by a language model on your machine**.

Before anything runs, the code is checked for constructs a pure function has no
business using: `require`, `import`, `process`, `child_process`, `fetch`, `eval`,
`Function`, `globalThis`, `Worker`. Anything that trips the check is failed
without being executed. What survives runs in a separate short-lived Node process
in an empty temp directory, with a 10 second timeout and a 256MB memory cap.

That is a guardrail, not a sandbox. If you add your own coding cases, or point
this at a model you do not trust, understand what you are running.

## What it is not

It tests models against **self-contained fake tools**, not your live calendar and
inbox. That is deliberate: it makes runs reproducible and lets you test any model
without an agent running. Use it to shortlist. Confirm the winner against your
real system before you commit to it.

The public defaults are intentionally small. Your ignored suite library can be
as specific and extensive as the jobs you need to test. The built-ins will tell
you that one model
routes tools reliably and another invents them. It will not tell you which is
better at a 200,000 token refactor.

## Prior art

Worth knowing about before you use this:

- [promptfoo](https://github.com/promptfoo/promptfoo) — the mature,
  general-purpose LLM eval framework. Config-driven, far more capable, has a web
  viewer with manual grading. Reach for it if you want a real testing framework.
- [aidatatools/ollama-benchmark](https://github.com/aidatatools/ollama-benchmark)
  — the most established Ollama throughput benchmark, if speed is all you need.
- [homebench](https://github.com/david-g-3654/homebench) — speed, memory and
  deterministically-graded quality in a terminal UI.

This one exists because none of them combine tool-calling scored on argument
accuracy, code scored by execution, blind human grading, and disk accounting that
understands shared layers.

## Layout

```
server.js              web server and JSON API
lib/ollama.js          Ollama client
lib/fixtures.js        the fake calendar, inbox, memory, diary
lib/scoring.js         deterministic scoring
lib/sandbox.js         runs model-written code against tests
lib/runner.js          the run matrix and aggregation
lib/inventory.js       blob-aware disk accounting
lib/load.js            loads your .local.js overrides
lib/suites.js          discovers built-in and ignored local suites
lib/assessor.js        yes/no marking by a local model, Jev or Claude
lib/report.js          the one-page "which model for which job" report
lib/paths.js           where runs and your own tests are saved
skills/                the Claude skill
lib/store.js           saves runs as JSON
benchmarks/            the cases, one file per battery
benchmarks/local/      your private suite library (gitignored)
public/                the UI
results/               your saved runs and scores (gitignored)
```

## Licence

MIT.
