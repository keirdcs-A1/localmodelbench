/**
 * The Builds tab. Pages written by models run in sandboxed frames without
 * same-origin access, behind a policy that blocks every network request.
 */
const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; form-action 'none'";

/**
 * Runs inside the sealed frame. A sealed page is refused saved storage, cookies
 * and pop-up boxes, which would fail pages that work in an ordinary browser. So
 * it gets stand-ins: storage that lasts until the page is redrawn, and boxes
 * that always say OK.
 */
function standIns() {
  const storage = () => {
    const saved = new Map();
    const api = {
      getItem: (k) => saved.get(String(k)) ?? null,
      setItem: (k, v) => { saved.set(String(k), String(v)); },
      removeItem: (k) => { saved.delete(String(k)); },
      clear: () => saved.clear(),
      key: (i) => [...saved.keys()][i] ?? null,
    };
    return new Proxy(api, {
      get: (t, k) => (k === "length" ? saved.size : k in t ? t[k] : saved.get(String(k))),
      set: (t, k, v) => { saved.set(String(k), String(v)); return true; },
      deleteProperty: (t, k) => { saved.delete(String(k)); return true; },
      has: (t, k) => k in t || saved.has(String(k)),
      ownKeys: () => [...saved.keys()],
      getOwnPropertyDescriptor: (t, k) => (saved.has(k) ? { value: saved.get(k), writable: true, enumerable: true, configurable: true } : undefined),
    });
  };
  const put = (target, name, value) => Object.defineProperty(target, name, { value, configurable: true, writable: true });
  put(window, "localStorage", storage());
  put(window, "sessionStorage", storage());
  put(window, "alert", () => {});
  put(window, "confirm", () => true);
  put(window, "prompt", (_, fallback) => fallback ?? "");
  put(document, "cookie", "");
}

/** Add the policy, the stand-ins and an error reporter ahead of anything the model wrote. */
export function sealed(html, frameId) {
  const report = `addEventListener("error",e=>parent.postMessage({frame:${JSON.stringify(frameId)},error:String(e.message)},"*"));`
    + `addEventListener("unhandledrejection",e=>parent.postMessage({frame:${JSON.stringify(frameId)},error:String(e.reason)},"*"));`;
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>(${standIns})();${report}</scr` + `ipt>${html}`;
}

export function createBuilds({ $, el, api, post, detail }) {
  let frames = [];
  let order = {};
  const viewing = {};
  addEventListener("message", (e) => {
    // Only listen to the frame the message claims to be from.
    const frame = frames.find((f) => f.iframe.contentWindow === e.source);
    if (!frame || typeof e.data?.error !== "string") return;
    if (frame.errors.length < 10 && !frame.errors.includes(e.data.error)) frame.errors.push(e.data.error);
    frame.note.textContent = `${frame.errors.length} error${frame.errors.length === 1 ? "" : "s"}: ${frame.errors[0]}`;
  });

  async function render() {
    const data = await detail();
    const all = (data?.run.results ?? []).map((r, id) => ({ ...r, id })).filter((r) => r.html);
    const picker = $("#build-case");
    const key = (r) => `${r.caseId}|${r.effort}|${r.repeat ?? 1}`;
    const keys = [...new Set(all.map(key))];
    const version = (r) => r.fixes?.length ?? 0;
    const newest = (r) => r.fixes?.at(-1) ?? r;
    const several = new Set(all.map((r) => r.effort)).size > 1;
    const chosen = keys.includes(picker.value) ? picker.value : keys[0];
    const labelTasks = (pages) => {
      picker.replaceChildren(...keys.map((k) => {
        const [task, effort, attempt] = k.split("|");
        const mine = pages.filter((r) => key(r) === k);
        const done = mine.filter((r) => newest(r).assessment).length;
        const of = mine[0].repetitions ?? 1;
        const name = [task, several && `effort ${effort}`, of > 1 && `attempt ${attempt} of ${of}`].filter(Boolean).join(", ");
        return el("option", { value: k, textContent: `${name}: ${done === mine.length ? "✓ marked" : `${done} of ${mine.length} marked`}`, selected: k === chosen });
      }));
      $("#build-progress").textContent = pages.length ? `${pages.filter((r) => newest(r).assessment).length} of ${pages.length} pages marked` : "";
    };
    labelTasks(all);
    const body = $("#builds-body");
    frames = [];
    if (!chosen) {
      body.replaceChildren(el("p", { className: "empty", textContent: "Run the Build suite first, then pick that run on the Scoreboard." }));
      return;
    }
    // A shuffled order that stays put while you work.
    const group = all.filter((r) => key(r) === chosen);
    order[data.run.id + chosen] ??= group.map((r) => r.id).sort(() => Math.random() - 0.5);
    const shown = order[data.run.id + chosen].map((id) => group.find((r) => r.id === id)).filter(Boolean);
    const revealed = shown.every((r) => newest(r).assessment);

    body.replaceChildren(...shown.map((r, i) => {
      // Which version is on show: 0 is the first shot, then one for each fix.
      const at = Math.min(viewing[`${data.run.id}|${r.id}`] ?? version(r), version(r));
      const current = at ? r.fixes[at - 1] : r;
      const iframe = el("iframe", { title: `Page ${i + 1}` });
      iframe.setAttribute("sandbox", "allow-scripts allow-forms");
      iframe.srcdoc = sealed(current.html, String(r.id));
      const note = el("p", { className: "muted" });
      const frame = { iframe, note, errors: [], id: r.id, newest: at === version(r), failed: (current.assessment?.items ?? []).filter((item) => !item.met).map((item) => item.criterion) };
      frames.push(frame);
      const answers = r.rubric.map((q, n) => current.assessment?.items[n]?.met ?? null);
      const versions = el("div", { className: "run-settings" }, ...[r, ...(r.fixes ?? [])].map((_, v) => {
        const button = el("button", { type: "button", className: "ghost", textContent: v ? `After fix ${v}` : "First shot" });
        button.setAttribute("aria-pressed", String(v === at));
        button.addEventListener("click", () => { viewing[`${data.run.id}|${r.id}`] = v; render(); });
        return button;
      }));
      const saved = el("span", { className: "muted", textContent: current.assessment ? `${Math.round(current.assessment.score * 100)}%` : "" });
      const questions = r.rubric.map((q, n) => {
        const row = el("div", { className: "question" }, el("span", { textContent: q }));
        for (const [label, met] of [["Yes", true], ["No", false]]) {
          const button = el("button", { type: "button", className: "ghost", textContent: label });
          button.setAttribute("aria-pressed", String(answers[n] === met));
          button.addEventListener("click", async () => {
            answers[n] = met;
            for (const other of row.querySelectorAll("button")) other.setAttribute("aria-pressed", String(other === button));
            if (answers.includes(null)) return;
            await api("/api/assess/submit", post({ runId: data.run.id, assessor: "you", results: [{ id: r.id, version: at, marks: answers.map((a) => ({ met: a })) }] }));
            // Redraw only once the names can be shown, so pages are not reset while you use them.
            saved.textContent = "Saved";
            const fresh = await detail();
            labelTasks(fresh.run.results.filter((x) => x.html));
            if (!revealed && shown.every((s) => newest(fresh.run.results[s.id]).assessment)) render();
            frame.failed = r.rubric.filter((_, k) => !answers[k]);
          });
          row.append(button);
        }
        return row;
      });
      return el("div", { className: "card" },
        el("h2", { textContent: `${revealed ? r.model : `Page ${i + 1}`}` }),
        version(r) ? versions : "", iframe, note, ...questions, saved);
    }));
  }

  // After a fix round, show the new version rather than the one last looked at.
  const showNewest = () => { for (const k of Object.keys(viewing)) delete viewing[k]; };
  $("#build-case").addEventListener("change", render);
  $("#fix-round").addEventListener("click", async () => {
    const withMarks = $("#fix-with-marks").checked;
    const requests = frames.filter((f) => f.newest).map((f) => ({ id: f.id, errors: f.errors, failed: withMarks ? f.failed : [] }));
    const status = $("#fix-status");
    try {
      const data = await detail();
      await api("/api/fix", post({ runId: data.run.id, requests }));
    } catch (error) {
      status.textContent = error.message;
      return;
    }
    $("#fix-round").disabled = true;
    const timer = setInterval(async () => {
      const job = await api("/api/fix/status").catch(() => null);
      if (!job) return;
      status.textContent = `${job.done} of ${job.total} fixed${job.error ? ` · ${job.error}` : ""}`;
      if (!job.running) {
        clearInterval(timer);
        $("#fix-round").disabled = false;
        showNewest();
        render();
      }
    }, 1500);
  });

  return { render };
}
