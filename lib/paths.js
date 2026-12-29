/**
 * Where saved runs and your own tests live.
 *
 * A git clone keeps them inside the folder, as before. An installed copy (npx or
 * npm) keeps them in ~/.localmodelbench, because the program folder is thrown
 * away on update.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isClone = existsSync(path.join(ROOT, ".git"));
const home = path.join(homedir(), ".localmodelbench");

const pick = (env, inClone, installed) =>
  env ? path.resolve(env) : path.join(isClone ? ROOT : home, isClone ? inClone : installed);

export const RESULTS_DIR = pick(process.env.LOCALMODELBENCH_RESULTS_DIR, "results", "results");
export const SUITES_DIR = pick(process.env.LOCALMODELBENCH_SUITES_DIR, path.join("benchmarks", "local"), "suites");
