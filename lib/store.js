/** Run persistence. Plain JSON files, no database. */
import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const RESULTS_DIR = process.env.LOCALMODELBENCH_RESULTS_DIR
  ? path.resolve(process.env.LOCALMODELBENCH_RESULTS_DIR)
  : path.join(ROOT, "results");
const SCORES_FILE = path.join(RESULTS_DIR, "human-scores.json");

async function ensureDir() {
  await mkdir(RESULTS_DIR, { recursive: true });
}

export async function saveRun(run) {
  if (!run || typeof run.id !== "string" || !run.id.trim()) {
    throw new Error("saveRun requires a valid string id");
  }
  await ensureDir();
  await writeFile(path.join(RESULTS_DIR, `${run.id}.json`), JSON.stringify(run, null, 2), "utf8");
}

export function reconcileRun(run) {
  if (!run || typeof run !== "object" || typeof run.id !== "string" || !run.id.trim() || run.status !== "running") return false;
  run.status = "interrupted";
  run.finishedAt = run.finishedAt || new Date().toISOString();
  run.done = Array.isArray(run.results) ? run.results.length : (run.done ?? 0);
  run.error = run.error || "Server process terminated before run completed";
  return true;
}

export async function reconcileStaleRuns({ activeRunId = null } = {}) {
  await ensureDir();
  const files = (await readdir(RESULTS_DIR)).filter((f) => f.endsWith(".json") && f !== "human-scores.json");
  const reconciled = [];
  for (const file of files) {
    try {
      const filePath = path.join(RESULTS_DIR, file);
      const run = JSON.parse(await readFile(filePath, "utf8"));
      if (run && typeof run === "object" && !Array.isArray(run)) {
        if (!run.id || typeof run.id !== "string" || !run.id.trim()) {
          run.id = path.basename(file, ".json");
        }
        if (typeof run.id === "string" && run.id.trim() && run.id !== activeRunId && reconcileRun(run)) {
          await saveRun(run);
          reconciled.push(run.id);
        }
      }
    } catch { /* skip unreadable */ }
  }
  return reconciled;
}

export async function loadRun(id, { activeRunId = null } = {}) {
  if (!id || typeof id !== "string" || path.basename(id) !== id || id.includes("..") || id.includes("/") || id.includes("\\")) {
    return null;
  }
  try {
    const run = JSON.parse(await readFile(path.join(RESULTS_DIR, `${id}.json`), "utf8"));
    if (!run || typeof run !== "object" || Array.isArray(run)) return null;
    if (!run.id || typeof run.id !== "string" || !run.id.trim()) {
      run.id = id;
    }
    if (run.id !== activeRunId && reconcileRun(run)) {
      await saveRun(run).catch(() => {});
    }
    return run;
  } catch {
    return null;
  }
}

export async function listRuns({ activeRunId = null } = {}) {
  await ensureDir();
  const files = (await readdir(RESULTS_DIR)).filter((f) => f.endsWith(".json") && f !== "human-scores.json");
  const runs = [];
  for (const file of files) {
    try {
      const run = JSON.parse(await readFile(path.join(RESULTS_DIR, file), "utf8"));
      if (!run || typeof run !== "object" || Array.isArray(run)) {
        continue;
      }
      if (!run.id || typeof run.id !== "string" || !run.id.trim()) {
        run.id = path.basename(file, ".json");
      }
      if (typeof run.id === "string" && run.id.trim()) {
        if (run.id !== activeRunId && reconcileRun(run)) {
          await saveRun(run).catch(() => {});
        }
        runs.push({
          id: run.id,
          startedAt: run.startedAt,
          finishedAt: run.finishedAt ?? null,
          status: run.status,
          models: run.config?.models ?? [],
          batteries: run.config?.batteries ?? [],
          tiers: run.config?.tiers ?? [],
          efforts: run.config?.efforts ?? [],
          cases: run.results?.length ?? 0,
        });
      }
    } catch { /* skip unreadable */ }
  }
  return runs.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
}

export async function loadHumanScores() {
  try {
    return JSON.parse(await readFile(SCORES_FILE, "utf8"));
  } catch {
    return {};
  }
}

export async function saveHumanScore(key, value) {
  await ensureDir();
  const scores = await loadHumanScores();
  if (value === null) delete scores[key];
  else scores[key] = value;
  await writeFile(SCORES_FILE, JSON.stringify(scores, null, 2), "utf8");
  return scores;
}
