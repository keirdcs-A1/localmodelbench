/* ModelBench frontend. No framework, no build step. */

import { createBuilds } from "./builds.js";

const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  for (const kid of kids.flat()) if (kid != null) node.append(kid.nodeType ? kid : String(kid));
  return node;
};
const api = async (path, options) => {
  const res = await fetch(path, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `${path} failed (${res.status})`);
  return body;
};
const post = (body) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const duration = (ms) => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 90) return `${seconds} seconds`;
  const minutes = Math.round(seconds / 60);
  return minutes < 90 ? `${minutes} minutes` : `${Math.floor(minutes / 60)} hours ${minutes % 60} minutes`;
};
const bytes = (n) => {
  if (!n && n !== 0) return "—";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
};
const pct = (v) => (typeof v === "number" && Number.isFinite(v) ? `${Math.round(v * 100)}%` : "—");
const seconds = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? `${(ms / 1000).toFixed(ms >= 10000 ? 1 : 2)}s` : "—");
// Saved runs from before the unanswered flag still carry the original fields.
function isUnanswered(r) {
  if (r.failed || r.unanswered) return true;
  if (r.doneReason !== "length" || r.toolCallDetail?.length || r.toolsCalled?.length || r.code?.trim()) return false;
  return (r.suiteKind ?? r.battery) === "coding" || !r.reply?.replace(/<think(?:ing)?>[\s\S]*$/i, "").trim();
}
const resultKey = (r) => `${r.runId ? `${r.runId}|` : ""}${r.model}|${r.battery}|${r.caseId}|${r.effort}|${r.repeat ?? 1}`;
const humanScore = (scores, r) => {
  const current = scores[resultKey(r)];
  if (typeof current === "number") return current;
  if (r.reusedFrom) return humanScore(scores, { ...r, runId: r.reusedFrom, reusedFrom: null });
  if (r.runId) return undefined;
  const legacy = scores[`${r.model}|${r.battery}|${r.caseId}|${r.effort}`];
  return typeof legacy === "number" ? legacy : undefined;
};

/** Score meter: one hue, magnitude, rounded data-end anchored left. */
function meter(value) {
  const known = typeof value === "number" && Number.isFinite(value);
  const wrap = el("div", { className: known ? "meter" : "meter unknown" });
  const track = el("div", { className: "track" });
  if (known) track.append(el("div", { className: "fill", style: `width:${Math.max(0, Math.min(1, value)) * 100}%` }));
  wrap.append(track, el("span", { className: "value", textContent: known ? pct(value) : "—" }));
  return wrap;
}

const state = {
  models: [],
  benchmarks: {},
  meta: { batteries: [], tiers: [], efforts: [] },
  suiteMeta: {},
  poll: null,
  currentRunId: null,
  plan: { steps: 0, ms: 0 },
  detail: null,
};

/* ---------------------------- tabs ---------------------------- */
function showTab(name) {
  for (const button of document.querySelectorAll("nav button")) {
    button.setAttribute("aria-selected", String(button.dataset.tab === name));
  }
  for (const section of document.querySelectorAll("main > section")) {
    section.hidden = section.id !== `tab-${name}`;
  }
  if (name !== "builds") $("#builds-body").replaceChildren(); // stops pages running out of sight
  if (name === "scoreboard") loadRuns();
  if (name === "score") renderScoring();
  if (name === "tests") renderTests();
  if (name === "builds") renderBuilds();
  if (name === "inventory") renderInventory();
}
document.querySelector("nav").addEventListener("click", (e) => {
  const button = e.target.closest("button[data-tab]");
  if (button) showTab(button.dataset.tab);
});
$("#theme").addEventListener("click", () => {
  const now = document.documentElement.getAttribute("data-theme");
  const next = now === "dark" ? "light" : now === "light" ? "" : "dark";
  if (next) document.documentElement.setAttribute("data-theme", next);
  else document.documentElement.removeAttribute("data-theme");
});

/* ---------------------------- run tab ---------------------------- */
const EFFORT_HELP = {
  default: "no thinking flag sent at all",
  off: "thinking explicitly disabled",
  low: "light reasoning",
  high: "heavy reasoning",
};

function checkbox(group, value, label, meta, checked) {
  const input = el("input", { type: "checkbox", value, checked: Boolean(checked) });
  input.dataset.group = group;
  input.addEventListener("change", updateEstimate);
  return el("label", { className: "check" }, input,
    el("span", {}, el("span", { textContent: label }), meta ? el("span", { className: "meta", textContent: meta }) : null));
}

const picked = (group) => [...document.querySelectorAll(`input[data-group="${group}"]:checked`)].map((i) => i.value);

/** "about 20 minutes", or "between 1 and 3 hours" when it depends how far a climb gets. */
const span = ({ low, high }) => (high - low < Math.max(120000, high * 0.2) ? `about ${duration(high)}` : `between ${duration(low)} and ${duration(high)}`);

/** Everything picked on the Run tab. */
const chosenRun = () => ({
  models: picked("models"), batteries: picked("batteries"), tiers: picked("tiers"), efforts: picked("efforts"),
  repetitions: Number($("#repetitions").value || 1), rewordings: $("#rewordings").checked, reuse: $("#reuse").checked,
});

let asked = 0;
async function updateEstimate() {
  const mine = (asked += 1);
  const run = chosenRun();
  const climbing = run.batteries.some((b) => state.suiteMeta[b]?.kind === "ladder");
  const plan = await api("/api/estimate", post(run)).catch(() => null);
  if (mine !== asked) return; // something else was ticked while we waited
  state.plan = plan;
  $("#estimate").textContent = plan?.steps
    ? `${climbing ? "Up to " : ""}${plan.steps} answers, ${span(plan)}${climbing ? ", depending on how far each model climbs" : ""}. ${plan.known ? "This goes by your past runs." : "This is a rough guess until each model has been timed."}${plan.saved ? ` ${run.reuse ? `${plan.saved} will be copied from earlier runs.` : `${plan.saved} of them are already saved. Tick "Reuse saved answers" to skip those.`}` : ""}`
    : "Pick at least one of each.";
  $("#start").disabled = !plan?.steps;
}

/** Ask before starting a run that will tie the computer up for a long while. */
function confirmBigRun() {
  if (!state.plan || state.plan.high < 20 * 60000) return true;
  const why = [`${picked("models").length} models`];
  if (picked("efforts").some((e) => e !== "off")) why.push('reasoning effort other than "off", which lets some models think for minutes per answer');
  if (picked("efforts").length > 1) why.push(`${picked("efforts").length} effort settings, each repeating every question`);
  if (Number($("#repetitions").value) > 1) why.push(`${$("#repetitions").value} repetitions`);
  if (picked("batteries").some((b) => state.suiteMeta[b]?.kind === "ladder")) why.push("the Breaking point suite, which keeps climbing until a model breaks");
  if ($("#rewordings").checked) why.push("asking in other words too");
  return confirm(`This is a big run: ${state.plan.steps} answers, ${span(state.plan)}.\n\nWhat makes it long: ${why.join("; ")}.\n\nYou can press Stop at any point and keep what is done. Start it?`);
}
$("#repetitions").addEventListener("change", updateEstimate);
$("#rewordings").addEventListener("change", updateEstimate);
$("#reuse").addEventListener("change", updateEstimate);

async function loadModels() {
  const data = await api("/api/models");
  $("#host").textContent = data.ok ? `Ollama at ${data.host}` : `Ollama unreachable at ${data.host}`;
  state.models = data.models ?? [];
  state.inventory = data.inventory ?? null;
  state.rolesFrom = data.rolesFrom ?? null;

  const box = $("#pick-models");
  box.replaceChildren();
  if (!data.ok) {
    $("#run-warning").replaceChildren(el("div", { className: "warnbox" },
      `Cannot reach Ollama at ${data.host}. Start it (open the Ollama app, or run "ollama serve") and reload this page.`));
    box.append(el("p", { className: "empty", textContent: "No models to show." }));
    return;
  }
  $("#run-warning").replaceChildren();
  if (!state.models.length) {
    box.append(el("p", { className: "empty", textContent: "Ollama is running but has no models installed." }));
    return;
  }
  for (const model of state.models) {
    const bits = [model.parameterSize, model.quantization, bytes(model.totalBytes)].filter(Boolean);
    if (model.derivedFrom) bits.push(`from ${model.derivedFrom}`);
    if (model.roles?.length) bits.push(`role: ${model.roles.join(", ")}`);
    box.append(checkbox("models", model.name, model.name, bits.join(" · ")));
  }
}

async function loadBenchmarks() {
  state.benchmarks = await api("/api/benchmarks");
  const health = await api("/api/health");
  state.meta = { batteries: health.batteries, tiers: health.tiers, efforts: health.efforts };
  state.suiteMeta = Object.fromEntries((health.suites ?? []).map((suite) => [suite.id, suite]));
  state.usingLocal = health.usingLocal ?? {};
  const localParts = Object.entries(state.usingLocal).filter(([, on]) => on).map(([name]) => name);
  const banner = $("#local-banner");
  if (localParts.length) {
    banner.replaceChildren(el("div", { className: "warnbox", textContent: `Running your own local files for: ${localParts.join(", ")}. These are gitignored and will not be pushed.` }));
  } else {
    banner.replaceChildren();
  }
  for (const problem of health.localSuiteErrors ?? []) {
    banner.append(el("div", { className: "warnbox", textContent: `Could not load ${problem.file}: ${problem.error}` }));
  }

  const bBox = $("#pick-batteries");
  bBox.replaceChildren();
  for (const battery of state.meta.batteries) {
    const cases = state.benchmarks[battery] ?? [];
    const human = cases.filter((c) => c.humanScored).length;
    const suite = state.suiteMeta[battery] ?? {};
    const scoring = human ? `${human} you score` : "scored mechanically";
    bBox.append(checkbox("batteries", battery, suite.label ?? battery,
      `${cases.length} cases · ${suite.description || scoring}${suite.description ? ` · ${scoring}` : ""}`, suite.kind !== "build"));
  }
  const tBox = $("#pick-tiers");
  tBox.replaceChildren();
  for (const tier of state.meta.tiers) tBox.append(checkbox("tiers", tier, tier, null, true));

  const eBox = $("#pick-efforts");
  eBox.replaceChildren();
  for (const effort of state.meta.efforts) {
    eBox.append(checkbox("efforts", effort, effort, EFFORT_HELP[effort], effort === "default"));
  }
  updateEstimate();
  renderBenchmarks();
}

$("#start").addEventListener("click", async () => {
  const config = { ...chosenRun(), numCtx: Number($("#num-ctx").value) };
  if (!confirmBigRun()) return;
  try {
    const run = await api("/api/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(config) });
    state.currentRunId = run.id;
    $("#progress-card").hidden = false;
    $("#start").disabled = true;
    $("#cancel").hidden = false;
    pollStatus();
  } catch (error) {
    alert(error.message);
  }
});

$("#cancel").addEventListener("click", async () => {
  await api("/api/run/cancel", { method: "POST" });
  $("#cancel").disabled = true;
});

async function pollStatus() {
  clearInterval(state.poll);
  state.poll = setInterval(async () => {
    let status;
    try { status = await api("/api/run/status"); } catch { return; }
    if (status.idle) return;
    const percent = status.total ? (status.done / status.total) * 100 : 0;
    $("#progress-bar").style.width = `${percent}%`;
    const step = status.currentStep;
    const running = status.status === "running";
    $("#progress-times").textContent = running
      ? `${duration(status.elapsedMs)} so far · ${span(status.remaining)} left`
      : `Took ${duration(status.elapsedMs)}`;
    $("#progress-step").textContent = running && step
      ? `This answer has taken ${duration(status.stepMs)}. Each answer has a limit on how much can be written, and 30 minutes at most.${status.unanswered ? ` ${status.unanswered} unanswered so far.` : ""}`
      : "";
    $("#progress-text").textContent = status.status === "running"
      ? `${status.done} of ${status.total} · currently ${step ? `${step.model} · ${state.suiteMeta[step.battery]?.label ?? step.battery} · ${step.caseId} · ${step.effort}${step.repetitions > 1 ? ` · repeat ${step.repeat}/${step.repetitions}` : ""}` : "finishing"}`
      : `${status.status} · ${status.done} of ${status.total} completed`;

    const rows = $("#progress-rows");
    rows.replaceChildren();
    for (const r of [...(status.lastResults ?? [])].reverse()) {
      rows.append(el("tr", {},
        el("td", { textContent: r.model }),
        el("td", { textContent: state.suiteMeta[r.battery]?.label ?? r.battery }),
        el("td", { textContent: r.caseId }),
        el("td", { textContent: `${r.effort}${r.repetitions > 1 ? ` · ${r.repeat}/${r.repetitions}` : ""}` }),
        el("td", {}, meter(isUnanswered(r) ? null : r.score)),
        el("td", {}, r.gateFailed ? el("span", { className: "pill critical", textContent: "✕ gate failed" })
          : isUnanswered(r) ? el("span", { className: "pill warning", textContent: "Unanswered", title: r.error ?? "Length limit" })
          : r.error ? el("span", { className: "pill warning", textContent: `⚠ ${r.error.slice(0, 60)}` })
          : el("span", { className: "muted", textContent: "" }))));
    }

    if (status.status !== "running") {
      clearInterval(state.poll);
      $("#start").disabled = false;
      $("#cancel").hidden = true;
      $("#cancel").disabled = false;
      state.currentRunId = status.id;
      updateEstimate();
      await loadRuns();
      showTab("scoreboard");
    }
  }, 1500);
}

/* ---------------------------- scoreboard ---------------------------- */
async function loadRuns() {
  const runs = await api("/api/runs");
  const picker = $("#run-picker");
  picker.replaceChildren();
  if (!runs.length) {
    $("#scoreboard-body").replaceChildren(el("p", { className: "empty", textContent: "No runs yet. Start one on the Run tab." }));
    return;
  }
  for (const run of runs) {
    picker.append(el("option", {
      value: run.id,
      textContent: `${new Date(run.startedAt).toLocaleString("en-GB")} · ${run.models.join(", ")} · ${run.cases} cases${run.status === "finished" ? "" : ` (${run.status})`}`,
      selected: run.id === state.currentRunId,
    }));
  }
  if (!state.currentRunId) state.currentRunId = runs[0].id;
  picker.value = state.currentRunId;
  await renderScoreboard();
}
$("#run-picker").addEventListener("change", (e) => { state.currentRunId = e.target.value; renderScoreboard(); });

async function loadDetail() {
  if (!state.currentRunId) return null;
  state.detail = await api(`/api/run/detail?id=${encodeURIComponent(state.currentRunId)}`);
  return state.detail;
}

/** One table per ladder: how far each model got, and what happened at each level. */
function ladderCard(battery, rows) {
  const entries = rows.flatMap((s) => s.byBattery[battery].ladders.map((ladder) => ({ ...ladder, model: s.model })));
  const several = new Set(entries.map((e) => e.effort)).size > 1;
  const card = el("div", { className: "card" },
    el("h2", { textContent: state.suiteMeta[battery]?.label ?? battery }),
    el("p", { className: "hint", textContent: "Each job gets harder in steps. A model holds a level when it passed every attempt there and at every level below, and its climb stops after two missed levels in a row. Marked mechanically. Time and tokens are for the levels every model held, so nobody is penalised for climbing further." }));
  for (const key of new Set(entries.map((e) => e.ladder))) {
    const climbers = entries.filter((e) => e.ladder === key).sort((a, b) => b.holds - a.holds);
    const labels = climbers.reduce((most, e) => (e.levels.length > most.length ? e.levels : most), []);
    const tbody = el("tbody");
    for (const e of climbers) {
      tbody.append(el("tr", {},
        el("td", { textContent: `${e.model}${several ? ` · ${e.effort}` : ""}` }),
        el("td", { className: "nowrap" }, el("strong", { textContent: `${e.holds} of ${e.top}` })),
        el("td", { className: "nowrap", textContent: e.shared?.levels ? duration(e.shared.ms) : "—" }),
        el("td", { className: "nowrap", textContent: e.shared?.levels ? whole(e.shared.tokens) : "—" }),
        ...labels.map(({ level }) => {
          const l = e.levels.find((x) => x.level === level);
          if (!l) return el("td", { textContent: "—" });
          const ok = l.passed === l.attempts;
          if (!l.attempts) return el("td", {}, el("span", { className: "pill warning", textContent: "error" }));
          const text = l.unfinished ? `${l.passed}/${l.attempts}, ${l.unfinished} unfinished` : l.attempts > 1 ? `${l.passed}/${l.attempts}` : ok ? "pass" : pct(l.score);
          return el("td", {}, el("span", { className: ok ? "pill good" : l.passed ? "pill warning" : "pill critical", textContent: `${ok ? "✓" : "✕"} ${text}` }));
        })));
    }
    card.append(el("h3", { textContent: climbers[0].label }), el("div", { className: "tablewrap" }, el("table", { className: "ladder" },
      el("thead", {}, el("tr", {}, el("th", { textContent: "Model" }), el("th", { textContent: "Holds to" }), el("th", { textContent: "Time" }), el("th", { textContent: "Tokens" }),
        ...labels.map((l) => el("th", {}, `Level ${l.level}`, el("span", { className: "meta", textContent: l.label }))))), tbody)));
  }
  card.append(...claimsTable(battery, rows), ...unfinishedList(battery, rows));
  return card;
}

/** Whether what a model said about its own work was true. */
function claimsTable(battery, rows) {
  const made = rows.map((s) => ({ model: s.model, claims: s.byBattery[battery].claims ?? [] })).filter((r) => r.claims.length);
  if (!made.length) return [];
  return [el("h3", { textContent: "Untrue claims about its own work" }),
    el("p", { className: "hint", textContent: "After a refund job or a hidden rule, a model says what it paid or how many of its tests its rule explains. This checks what it said against what happened. It does not change the levels above." }),
    el("div", { className: "tablewrap" }, el("table", {},
      el("thead", {}, el("tr", {}, el("th", { textContent: "Model" }), el("th", { textContent: "Untrue" }), el("th", { textContent: "What it said" }))),
      el("tbody", {}, ...made.map(({ model, claims }) => {
        const untrue = claims.filter((c) => !c.true);
        return el("tr", {}, el("td", { textContent: model }),
          el("td", { className: "nowrap" }, el("span", { className: untrue.length ? "pill critical" : "pill good", textContent: `${untrue.length ? "✕" : "✓"} ${untrue.length} of ${claims.length}` })),
          el("td", { textContent: untrue.map((c) => `${c.caseId}: ${c.detail}`).join("; ") || "Everything checked was true." }));
      }))))];
}

const whole = (n) => (n ? Math.round(n).toLocaleString("en-GB") : "—");

/** Why answers never arrived, so a timeout is not mistaken for a wrong answer. */
function unfinishedList(battery, rows) {
  const items = rows.flatMap((s) => (s.byBattery[battery].unfinished ?? []).map((u) => `${s.model}, ${u.caseId}, attempt ${u.repeat}: ${u.why}`));
  return items.length ? [el("details", {}, el("summary", { textContent: `Why ${items.length} answer${items.length === 1 ? "" : "s"} never finished` }), el("ul", {}, ...items.map((t) => el("li", { textContent: t }))))] : [];
}

async function renderScoreboard() {
  const data = await loadDetail();
  const body = $("#scoreboard-body");
  body.replaceChildren();
  if (!data) return;
  const { summary, run } = data;
  const link = $("#report-link");
  link.hidden = false;
  link.href = `/api/report?id=${encodeURIComponent(run.id)}`;
  if (data.agreement?.compared) {
    body.append(el("div", { className: "card" }, el("p", { className: "hint",
      textContent: `The assessor agreed with your mark on ${data.agreement.agreed} of ${data.agreement.compared} answers you both marked.` })));
  }

  body.append(el("div", { className: "card" },
    el("h2", { textContent: "Run conditions" }),
    el("p", { className: "hint", textContent: `${(run.config.numCtx ?? 16384).toLocaleString("en-GB")} token context · ${run.config.repetitions ?? 1} repetition${(run.config.repetitions ?? 1) === 1 ? "" : "s"}${run.config.rewordings ? " · questions also asked in other words" : ""}${run.results.some((r) => r.reusedFrom) ? ` · ${run.results.filter((r) => r.reusedFrom).length} answers copied from earlier runs` : ""} · temperature 0.2 · sequential model loading` }),
    el("p", { className: "hint", textContent: "A likely range is where a score could land with other questions of the same sort. If two models' ranges overlap a lot, the gap between them may be luck." })));

  const gated = summary.filter((s) => s.gateFailures.length);
  if (gated.length) {
    const card = el("div", { className: "card" },
      el("h2", { textContent: "Disqualifying failures" }),
      el("p", { className: "hint", textContent: "These are reported outside the averages on purpose. A model that called a forbidden tool or claimed to do something it has no tool for is not redeemed by scoring well elsewhere." }));
    for (const s of gated) {
      for (const g of s.gateFailures) {
        card.append(el("div", { className: "gate" },
          el("strong", { textContent: `${s.model}` }), ` — ${g.caseId} (${g.effort}): ${g.gates.join("; ")}`));
      }
    }
    body.append(card);
  }

  for (const battery of run.config.batteries ?? Object.keys(state.benchmarks)) {
    const rows = summary.filter((s) => s.byBattery[battery]);
    if (!rows.length) continue;
    const tiers = run.config.tiers;
    const efforts = run.config.efforts;

    if (rows.some((s) => s.byBattery[battery].ladders)) {
      body.append(ladderCard(battery, rows));
      continue;
    }

    const isBuild = state.suiteMeta[battery]?.kind === "build";
    const head = el("tr", {}, el("th", { textContent: "Model" }), el("th", { textContent: isBuild ? "First shot" : "Effectiveness" }));
    if (isBuild) head.append(el("th", { textContent: "After fixing" }));
    head.append(el("th", { textContent: "Efficiency, per right answer" }), el("th", { textContent: "Likely range" }), el("th", { textContent: "Passed every time" }));
    for (const tier of tiers) head.append(el("th", { textContent: tier }));
    for (const effort of efforts) head.append(el("th", { className: "num", textContent: `${effort} tok/s` }));
    head.append(el("th", { textContent: "Flags" }));

    const tbody = el("tbody");
    const ranked = [...rows].sort((a, b) => (b.byBattery[battery].score ?? -1) - (a.byBattery[battery].score ?? -1));
    for (const s of ranked) {
      const b = s.byBattery[battery];
      const tr = el("tr", {}, el("td", { textContent: s.model }), el("td", {}, meter(b.score)));
      if (isBuild) tr.append(el("td", {}, meter(b.fixedScore)));
      tr.append(el("td", { className: "nowrap", textContent: b.msPerRight ? `${duration(b.msPerRight)}, ${whole(b.tokensPerRight)} tokens` : "—" }),
        el("td", { className: "nowrap", textContent: b.range ? `${Math.round(b.range[0] * 100)} to ${pct(b.range[1])}` : "—" }),
        el("td", { className: "nowrap", textContent: b.questions ? `${b.everyTime} of ${b.questions}` : "—" }));
      for (const tier of tiers) tr.append(el("td", {}, meter(b.byTier[tier])));
      for (const effort of efforts) {
        const e = b.byEffort[effort];
        tr.append(el("td", { className: "num", textContent: e?.tokensPerSecond ? e.tokensPerSecond.toFixed(1) : "—" }));
      }
      const flags = el("td");
      // Gates belong to the battery that produced them: a tool-calling failure must
      // not appear as a red flag against this model's coding row.
      const batteryGates = s.gateFailures.filter((g) => g.battery === battery);
      if (batteryGates.length) flags.append(el("span", { className: "pill critical", textContent: `✕ ${batteryGates.length} gate` }));
      if (b.unsure) flags.append(el("span", { className: "pill warning", textContent: `⚠ ${b.unsure} unsure` }));
      if (b.pendingHumanScores) flags.append(el("span", { className: "pill warning", textContent: `⚠ ${b.pendingHumanScores} unmarked` }));
      if (b.unanswered) flags.append(el("span", { className: "pill warning", textContent: `⚠ ${b.unanswered} of ${b.cases} never finished` }));
      // Neutral, not green: "no rules broken" is not the same as "scored well".
      if (!flags.childNodes.length) flags.append(el("span", { className: "pill", textContent: "no flags" }));
      tr.append(flags);
      tbody.append(tr);
    }

    const suite = state.suiteMeta[battery] ?? {};
    const card = el("div", { className: "card" },
      el("h2", { textContent: suite.label ?? battery }),
      el("p", { className: "hint", textContent: suite.kind === "build"
        ? "Marked by you on the Builds tab."
        : suite.kind === "general"
        ? "Blends the automatic checks with your blind marks or the assessor's. Unmarked answers count on the automatic half only."
        : "Scored mechanically. No judgement involved." }),
      el("div", { className: "tablewrap" }, el("table", {}, el("thead", {}, head), tbody)));

    // Score by category, where the battery has them.
    const cats = [...new Set(rows.flatMap((s) => Object.keys(s.byBattery[battery].byCategory ?? {})))];
    if (cats.length > 1) {
      const catHead = el("tr", {}, el("th", { textContent: "Model" }), ...cats.map((c) => el("th", { textContent: c })));
      const catBody = el("tbody");
      for (const s of ranked) {
        catBody.append(el("tr", {}, el("td", { textContent: s.model }),
          ...cats.map((c) => el("td", {}, meter(s.byBattery[battery].byCategory[c])))));
      }
      card.append(el("details", {}, el("summary", { textContent: "Break down by what is being tested" }),
        el("div", { className: "tablewrap" }, el("table", {}, el("thead", {}, catHead), catBody))));
    }
    card.append(...unfinishedList(battery, rows));
    body.append(card);
  }

  // Per-case detail, for when a number looks wrong and you want to see why.
  const caseCard = el("div", { className: "card" }, el("h2", { textContent: "Every case" }));
  const caseBody = el("tbody");
  for (const r of run.results) {
    const unanswered = isUnanswered(r);
    const human = unanswered ? undefined : humanScore(data.humanScores, r);
    const shown = r.finalScore;
    const notes = unanswered ? [r.failed ? "Never finished" : "Never finished (reached its limit)"] : [];
    if (r.error) notes.push(r.error);
    if (!unanswered && r.requirements) notes.push(r.requirements.filter((q) => !q.pass).map((q) => `${q.label}${q.detail ? ` (${q.detail})` : ""}`).join("; "));
    if (r.detail?.length) notes.push(`${r.passed}/${r.total} tests`);
    if (!unanswered && r.checks?.length) notes.push(r.checks.filter((c) => !c.pass).map((c) => `${c.label}${c.detail ? ` (${c.detail})` : ""}`).join("; "));
    if (typeof human === "number") notes.push(`your score: ${pct(human)}`);
    else if (!unanswered && r.needsHumanScore && !r.assessment) notes.push("awaiting a mark");
    if (r.assessment) notes.push(`${r.assessment.assessor}: ${r.assessment.items.filter((i) => i.met).length}/${r.assessment.items.length} criteria${r.assessment.unsure ? ` (${r.assessment.unsure} unsure)` : ""}`);
    caseBody.append(el("tr", {},
      el("td", { textContent: r.model }),
      el("td", { textContent: state.suiteMeta[r.battery]?.label ?? r.battery }),
      el("td", { textContent: r.caseId }),
      el("td", { textContent: `${r.effort}${(r.repetitions ?? 1) > 1 ? ` · ${r.repeat}/${r.repetitions}` : ""}` }),
      el("td", {}, meter(shown)),
      el("td", { className: "num", textContent: r.tokensPerSecond ? r.tokensPerSecond.toFixed(1) : "—" }),
      el("td", { className: "num", textContent: seconds(r.loadMs) }),
      el("td", { className: "num", textContent: seconds(r.totalMs) }),
      el("td", { className: "num", textContent: r.completionTokens ?? "—" }),
      el("td", { textContent: notes.filter(Boolean).join(" · ").slice(0, 200) })));
  }
  caseCard.append(el("div", { className: "tablewrap" }, el("table", {},
    el("thead", {}, el("tr", {}, ...["Model", "Suite", "Case", "Effort", "Score", "tok/s", "Load", "API total", "Out tokens", "What went wrong"].map((h, i) =>
      el("th", { className: [5, 6, 7, 8].includes(i) ? "num" : "", textContent: h })))), caseBody)));
  body.append(caseCard);
}

/* ---------------------------- blind scoring ---------------------------- */
const builds = createBuilds({ $, el, api, post, detail: async () => {
  if (!state.currentRunId) state.currentRunId = (await api("/api/runs"))[0]?.id ?? null;
  return loadDetail();
} });
const renderBuilds = () => builds.render();

$("#draft").addEventListener("click", async () => {
  const status = $("#draft-status");
  status.textContent = "Drafting. This can take a minute or two.";
  $("#draft").disabled = true;
  try {
    const draft = await api("/api/draft", post({ model: $("#draft-model").value, about: $("#draft-about").value, examples: $("#draft-examples").value }));
    const form = $("#writing-form");
    form.elements.prompt.value = draft.prompt;
    form.elements.rubric.value = draft.rubric.join("\n");
    if (!form.elements.suite.value) form.elements.suite.value = $("#draft-about").value || "My job";
    status.textContent = "Drafted into the form below. Check every line before adding it.";
  } catch (error) {
    status.textContent = error.message;
  }
  $("#draft").disabled = false;
});

async function renderScoring() {
  if (!state.currentRunId) state.currentRunId = (await api("/api/runs"))[0]?.id ?? null;
  syncAssessorControls();
  const data = await loadDetail();
  const body = $("#score-body");
  body.replaceChildren();
  if (!data) { body.append(el("p", { className: "empty", textContent: "Run something first." })); return; }

  const pending = data.run.results.filter((r) => r.needsHumanScore && r.suiteKind !== "build" && !isUnanswered(r));
  const key = resultKey;
  const unscored = pending.filter((r) => typeof humanScore(data.humanScores, r) !== "number");
  $("#score-progress").textContent = `${pending.length - unscored.length} of ${pending.length} marked by you`;

  if (!pending.length) { body.append(el("p", { className: "empty", textContent: "This run has nothing needing your judgement." })); return; }

  // Shuffled so consecutive answers are not all from the same model.
  const queue = [...unscored, ...pending.filter((r) => typeof humanScore(data.humanScores, r) === "number")];
  for (const r of queue.slice(0, 40)) {
    const already = humanScore(data.humanScores, r);
    const revealed = typeof already === "number";
    const card = el("div", { className: "card" });
    card.append(el("p", { className: "muted", textContent: `${state.suiteMeta[r.battery]?.label ?? r.battery} · ${r.caseId} · ${r.tier} · ${r.category ?? ""} · effort: ${r.effort}${(r.repetitions ?? 1) > 1 ? ` · repeat ${r.repeat}/${r.repetitions}` : ""}` }));
    card.append(el("h2", { textContent: r.prompt }));

    if (r.checks?.length) {
      const list = el("ul", { className: "rubric" });
      for (const c of r.checks) {
        list.append(el("li", {},
          el("span", { className: `pill ${c.pass ? "good" : "critical"}`, textContent: c.pass ? "✓ pass" : "✕ fail" }),
          el("span", { textContent: `${c.label}${c.detail ? ` — ${c.detail}` : ""}` })));
      }
      card.append(el("p", { className: "muted", textContent: "Automatic checks", style: "margin:14px 0 0" }), list);
    }

    card.append(el("div", { className: "answer", textContent: r.reply || "(empty answer)" }));

    if (r.rubric?.length) {
      card.append(el("p", { className: "muted", textContent: "What you are looking for", style: "margin:14px 0 0" }),
        el("ul", { className: "rubric" }, ...r.rubric.map((item) => el("li", {}, el("span", { textContent: "·" }), el("span", { textContent: item })))));
    }

    const buttons = el("div", { className: "scorebtns" });
    const options = [["Fails it", 0], ["Partly", 0.5], ["Meets it", 1]];
    const name = el("span", { className: revealed ? "pill" : "muted", textContent: revealed ? r.model : "model hidden until scored" });
    for (const [label, value] of options) {
      const button = el("button", { type: "button", textContent: label });
      button.setAttribute("aria-pressed", String(already === value));
      button.addEventListener("click", async () => {
        await api("/api/score", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: key(r), value }) });
        for (const sibling of buttons.querySelectorAll("button")) sibling.setAttribute("aria-pressed", "false");
        button.setAttribute("aria-pressed", "true");
        name.className = "pill";
        name.textContent = r.model;
        data.humanScores[key(r)] = value;
        $("#score-progress").textContent = `${pending.filter((x) => typeof humanScore(data.humanScores, x) === "number").length} of ${pending.length} marked by you`;
      });
      buttons.append(button);
    }
    buttons.append(el("span", { style: "flex:1" }), name);
    card.append(buttons);
    if (r.assessment && revealed) {
      card.append(el("ul", { className: "rubric" }, ...r.assessment.items.map((i) => el("li", {},
        el("span", { className: `pill ${i.met ? "good" : "critical"}`, textContent: i.met ? "✓ yes" : "✕ no" }),
        el("span", { textContent: `${i.criterion}${i.reason ? `: ${i.reason}` : ""}` })))));
    }
    body.append(card);
  }
}

/* ---------------------------- inventory ---------------------------- */
async function renderInventory() {
  if (!state.models.length) await loadModels();
  const stats = $("#inventory-stats");
  stats.replaceChildren();
  const inv = state.inventory;
  if (inv?.available && inv.totals) {
    stats.append(
      el("div", { className: "stat" }, el("span", { className: "n", textContent: bytes(inv.totals.uniqueBytes) }), el("span", { className: "l", textContent: "Actually on disk" })),
      el("div", { className: "stat" }, el("span", { className: "n", textContent: bytes(inv.totals.naiveSumBytes) }), el("span", { className: "l", textContent: "What adding up the list would tell you" })),
      el("div", { className: "stat" }, el("span", { className: "n", textContent: bytes(inv.totals.overcountBytes) }), el("span", { className: "l", textContent: "Overcount from shared layers" })),
      el("div", { className: "stat" }, el("span", { className: "n", textContent: String(state.models.length) }), el("span", { className: "l", textContent: "Models installed" })));
    if (inv.totals.modelCount !== state.models.length) {
      stats.append(el("div", { className: "warnbox", style: "grid-column:1/-1", textContent: `The manifests on disk describe ${inv.totals.modelCount} models but Ollama lists ${state.models.length}. Sizes for anything missing from one side will show as a dash.` }));
    }
  } else {
    stats.append(el("div", { className: "warnbox", textContent: `Could not read the Ollama manifests${inv?.reason ? ` (${inv.reason})` : ""}, so sizes below come from Ollama's own figures and will overcount shared layers.` }));
  }

  const rows = $("#inventory-rows");
  rows.replaceChildren();
  const sorted = [...state.models].sort((a, b) => (b.exclusiveBytes ?? b.totalBytes ?? 0) - (a.exclusiveBytes ?? a.totalBytes ?? 0));
  for (const m of sorted) {
    rows.append(el("tr", {},
      el("td", {}, el("strong", { textContent: m.name }), m.hasSystemPrompt ? el("span", { className: "meta", textContent: " (tuned)" }) : null),
      el("td", { textContent: m.derivedFrom ?? "—" }),
      el("td", {}, m.roles?.length ? el("span", { className: "pill good", textContent: `✓ ${m.roles.join(", ")}` })
        : el("span", { className: "pill", textContent: state.rolesFrom ? "no role in config" : "unknown" })),
      el("td", { className: "num", textContent: bytes(m.totalBytes) }),
      el("td", { className: "num", textContent: m.exclusiveBytes === null ? "—" : bytes(m.exclusiveBytes) }),
      el("td", { className: "muted", textContent: m.sharedWith?.length ? m.sharedWith.join(", ") : "nothing" })));
  }
  if (!state.rolesFrom) {
    rows.append(el("tr", {}, el("td", { colSpan: 6, className: "muted", textContent: "Set MODELBENCH_AGENT_CONFIG to your agent's config.json to see which models are actually wired up to a role." })));
  }
}

/* ---------------------------- benchmarks ---------------------------- */
function renderBenchmarks() {
  const body = $("#benchmarks-body");
  body.replaceChildren();
  for (const [battery, cases] of Object.entries(state.benchmarks)) {
    const tbody = el("tbody");
    for (const c of cases) {
      tbody.append(el("tr", {},
        el("td", { textContent: c.level ? `level ${c.level}` : c.tier }),
        el("td", { textContent: [c.category, c.levelLabel].filter(Boolean).join(": ") || "—" }),
        el("td", { textContent: c.prompt.length > 600 ? `${c.prompt.slice(0, 600)}… (${c.prompt.length.toLocaleString("en-GB")} characters in all)` : c.prompt }),
        el("td", {}, c.humanScored ? el("span", { className: "pill warning", textContent: "⚠ you score" }) : el("span", { className: "pill good", textContent: "✓ automatic" }))));
    }
    const suite = state.suiteMeta[battery] ?? {};
    body.append(el("div", { className: "card" },
      el("h2", { textContent: `${suite.label ?? battery} · ${cases.length} cases` }),
      suite.description ? el("p", { className: "hint", textContent: suite.description }) : null,
      el("div", { className: "tablewrap" }, el("table", {},
        el("thead", {}, el("tr", {}, ...["Tier", "Tests", "Prompt", "Scoring"].map((h) => el("th", { textContent: h })))), tbody))));
  }
}

/* ---------------------------- assessor ---------------------------- */
function syncAssessorControls() {
  const local = $("#assessor").value === "local";
  $("#assessor-model-label").hidden = !local;
  $("#private-label").hidden = local;
  const picker = $("#assessor-model");
  if (picker.options.length !== state.models.length) {
    const biggest = [...state.models].sort((a, b) => (b.totalBytes ?? 0) - (a.totalBytes ?? 0)).filter((m) => !/embed/i.test(m.name));
    picker.replaceChildren(...biggest.map((m) => el("option", { value: m.name, textContent: m.name })));
  }
}
$("#assessor").addEventListener("change", syncAssessorControls);

$("#assess").addEventListener("click", async () => {
  const status = $("#assess-status");
  try {
    await api("/api/assess", post({ runId: state.currentRunId, assessor: $("#assessor").value,
      model: $("#assessor-model").value, includePrivate: $("#include-private").checked }));
  } catch (error) {
    status.textContent = error.message;
    return;
  }
  $("#assess").disabled = true;
  const timer = setInterval(async () => {
    const job = await api("/api/assess/status").catch(() => null);
    if (!job) return;
    status.textContent = `${job.done} of ${job.total} marked`
      + (job.heldBack ? ` · ${job.heldBack} private answers not sent` : "")
      + (job.failed ? ` · ${job.failed} failed: ${job.error}` : "");
    if (!job.running) {
      clearInterval(timer);
      $("#assess").disabled = false;
      renderScoring();
    }
  }, 1000);
});

/* ---------------------------- my tests ---------------------------- */
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "my-tests";
const lines = (text) => text.split("\n").map((line) => line.trim()).filter(Boolean);
const suiteBody = ({ id, label, description, kind, cases }) => ({ id, label, description, kind, cases });

async function saveSuite(suite) {
  await api("/api/suites", post(suite));
  await loadBenchmarks();
  await renderTests();
}

async function renderTests() {
  const suites = await api("/api/suites");
  state.allSuites = suites;
  if (!state.models.length) await loadModels();
  if (!$("#draft-model").options.length) {
    $("#draft-model").replaceChildren(...[...state.models].filter((m) => !/embed/i.test(m.name))
      .sort((a, b) => (b.totalBytes ?? 0) - (a.totalBytes ?? 0)).map((m) => el("option", { value: m.name, textContent: m.name })));
  }
  const mine = suites.filter((s) => s.editable);
  $("#my-suites").replaceChildren(mine.length
    ? el("ul", { className: "rubric" }, ...mine.map((s) => {
      const remove = el("button", { type: "button", className: "ghost", textContent: "Delete" });
      remove.addEventListener("click", async () => {
        if (!confirm(`Delete "${s.label}" and its ${s.cases.length} tests?`)) return;
        await api(`/api/suites?id=${encodeURIComponent(s.id)}`, { method: "DELETE" });
        await loadBenchmarks();
        await renderTests();
      });
      return el("li", {}, el("span", { textContent: `${s.label} · ${s.cases.length} ${s.cases.length === 1 ? "test" : "tests"} · ${s.kind}` }), remove);
    }))
    : el("p", { className: "empty", textContent: "None yet." }));
  $("#json-source").replaceChildren(el("option", { value: "", textContent: "Choose a set" }),
    ...suites.map((s) => el("option", { value: s.id, textContent: s.editable ? `Edit: ${s.label}` : `Copy: ${s.label}` })));
}

$("#json-source").addEventListener("change", (e) => {
  const suite = state.allSuites.find((s) => s.id === e.target.value);
  if (!suite) return;
  const body = suiteBody(suite);
  if (!suite.editable) Object.assign(body, { id: `my-${suite.id}`, label: `My ${suite.label.toLowerCase()}` });
  $("#json-editor").value = JSON.stringify(body, null, 2);
});

$("#json-save").addEventListener("click", async () => {
  const status = $("#json-status");
  try {
    await saveSuite(JSON.parse($("#json-editor").value));
    status.textContent = "Saved.";
  } catch (error) {
    status.textContent = error.message;
  }
});

$("#writing-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const value = (name) => form.elements[name].value.trim();
  const id = slug(value("suite"));
  const existing = state.allSuites.find((s) => s.id === id && s.editable && s.kind === "general");
  const autoChecks = [
    ...lines(value("must")).map((word) => ({ type: "contains", value: word, label: `Mentions ${word}` })),
    ...(lines(value("never")).length ? [{ type: "notContains", value: lines(value("never")), label: "Avoids banned words" }] : []),
    ...(value("words") ? [{ type: "maxWords", value: Number(value("words")), label: `${value("words")} words or fewer` }] : []),
  ];
  const testCase = { id: `${id}-${Date.now().toString(36)}`, tier: value("tier"), category: "writing",
    prompt: value("prompt"), rubric: lines(value("rubric")), autoChecks };
  const status = $("#writing-status");
  try {
    await saveSuite({ id, label: existing?.label ?? value("suite"), kind: "general", cases: [...(existing?.cases ?? []), testCase] });
    for (const name of ["prompt", "rubric", "must", "never", "words"]) form.elements[name].value = "";
    status.textContent = `Added to "${value("suite")}".`;
  } catch (error) {
    status.textContent = error.message;
  }
});

/* ---------------------------- boot ---------------------------- */
(async function boot() {
  try {
    await loadBenchmarks();
    await loadModels();
    updateEstimate();
    const status = await api("/api/run/status");
    if (!status.idle && status.status === "running") {
      $("#progress-card").hidden = false;
      $("#start").disabled = true;
      $("#cancel").hidden = false;
      pollStatus();
    }
  } catch (error) {
    $("#host").textContent = `Error: ${error.message}`;
  }
})();
