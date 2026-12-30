/**
 * The Builds tab. Pages written by models run in sandboxed frames without
 * same-origin access, behind a policy that blocks every network request.
 */
const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; form-action 'none'";

/** Add the policy and an error reporter ahead of anything the model wrote. */
export function sealed(html, frameId) {
  const report = `addEventListener("error",e=>parent.postMessage({frame:${JSON.stringify(frameId)},error:String(e.message)},"*"));`
    + `addEventListener("unhandledrejection",e=>parent.postMessage({frame:${JSON.stringify(frameId)},error:String(e.reason)},"*"));`;
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>${report}</scr` + `ipt>${html}`;
}

export function createBuilds({ $, el, api, post, detail }) {
  let frames = [];
  let order = {};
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
    const chosen = keys.includes(picker.value) ? picker.value : keys[0];
    picker.replaceChildren(...keys.map((k) => el("option", { value: k, textContent: k.split("|")[0], selected: k === chosen })));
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
    const version = (r) => r.fixes?.length ?? 0;
    const newest = (r) => r.fixes?.at(-1) ?? r;
    const revealed = shown.every((r) => newest(r).assessment);

    body.replaceChildren(...shown.map((r, i) => {
      const current = newest(r);
      const iframe = el("iframe", { title: `Page ${i + 1}` });
      iframe.setAttribute("sandbox", "allow-scripts allow-forms");
      iframe.srcdoc = sealed(current.html, String(r.id));
      const note = el("p", { className: "muted" });
      const frame = { iframe, note, errors: [], id: r.id, failed: (current.assessment?.items ?? []).filter((item) => !item.met).map((item) => item.criterion) };
      frames.push(frame);
      const answers = r.rubric.map((q, n) => current.assessment?.items[n]?.met ?? null);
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
            await api("/api/assess/submit", post({ runId: data.run.id, assessor: "you", results: [{ id: r.id, version: version(r), marks: answers.map((a) => ({ met: a })) }] }));
            // Redraw only once the names can be shown, so pages are not reset while you use them.
            saved.textContent = "Saved";
            const fresh = await detail();
            if (shown.every((s) => newest(fresh.run.results[s.id]).assessment)) render();
            frame.failed = r.rubric.filter((_, k) => !answers[k]);
          });
          row.append(button);
        }
        return row;
      });
      return el("div", { className: "card" },
        el("h2", { textContent: `${revealed ? r.model : `Page ${i + 1}`}${version(r) ? ` · after fix ${version(r)}` : ""}` }),
        iframe, note, ...questions, saved);
    }));
  }

  $("#build-case").addEventListener("change", render);
  $("#fix-round").addEventListener("click", async () => {
    const withMarks = $("#fix-with-marks").checked;
    const requests = frames.map((f) => ({ id: f.id, errors: f.errors, failed: withMarks ? f.failed : [] }));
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
        render();
      }
    }, 1500);
  });

  return { render };
}
