// Imported first by every test file so tests never touch real results or a real Ollama.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import http from "node:http";
import path from "node:path";

const dir = mkdtempSync(path.join(tmpdir(), "localmodelbench-test-"));
process.env.LOCALMODELBENCH_RESULTS_DIR = dir;
process.env.LOCALMODELBENCH_SUITES_DIR = path.join(dir, "suites");
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));

// Stub Ollama: chat replies after a short delay so run-lifecycle tests have a window to act in.
let chatDelayMs = 150;
export function setChatDelay(ms) {
  chatDelayMs = ms;
}
const replies = [];
export function queueChatReply(body, status = 200) {
  replies.push({ status, body });
}
const stub = http.createServer((req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  req.resume();
  req.on("end", () => {
    if (req.url === "/api/tags") return send(200, { models: [] });
    if (req.url === "/api/generate" || req.url === "/api/show") return send(200, {});
    if (req.url === "/api/chat") {
      const next = replies.shift();
      if (next) return send(next.status, next.body);
      return setTimeout(() => send(200, { message: { role: "assistant", content: "stub" }, done: true }), chatDelayMs);
    }
    send(404, { error: "not found" });
  });
});
// Other ES modules can initialise while the listener starts. Fail closed.
process.env.OLLAMA_HOST = "http://127.0.0.1:1";
await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
stub.unref();
process.env.OLLAMA_HOST = `http://127.0.0.1:${stub.address().port}`;
