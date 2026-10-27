import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

function git(args) {
  const env = {
    ...process.env,
    PATH: ["/opt/homebrew/bin", "/usr/local/bin", process.env.PATH].filter(Boolean).join(":"),
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
  };
  if (!process.env.DEVELOPER_DIR && existsSync("/Library/Developer/CommandLineTools")) {
    env.DEVELOPER_DIR = "/Library/Developer/CommandLineTools";
  }

  const res = spawnSync("git", args, {
    cwd: new URL("..", import.meta.url),
    encoding: "utf8",
    timeout: 10000,
    stdio: ["ignore", "pipe", "pipe"],
    env,
  });

  if (res.error) {
    if (res.error.code === "ETIMEDOUT") throw new Error("git command timed out after 10000ms");
    if (res.error.code === "ENOENT") throw new Error("git executable not found in PATH");
    throw res.error;
  }
  if (res.status === 69) {
    throw new Error("Xcode license not accepted. Agree via 'sudo xcodebuild -license' or use Command Line Tools.");
  }
  return res;
}

const protectedPaths = ["benchmarks/local", "results"];
const allowedTracked = new Set(["results/.gitkeep"]);
for (const path of protectedPaths) {
  const tracked = git(["ls-files", path]);
  if (tracked.status !== 0) throw new Error(tracked.stderr.trim() || `git ls-files failed for ${path}`);
  const leaks = tracked.stdout.trim().split("\n").filter(Boolean).filter((file) => !allowedTracked.has(file));
  if (leaks.length) throw new Error(`private path is tracked:\n${leaks.join("\n")}`);
}

for (const sentinel of ["benchmarks/local/privacy-sentinel.js", "results/privacy-sentinel.json"]) {
  const ignored = git(["check-ignore", "-q", sentinel]);
  if (ignored.status !== 0) throw new Error(`${sentinel} is not protected by .gitignore`);
}

console.log("Privacy boundary OK: local suites and saved results are ignored and untracked.");
