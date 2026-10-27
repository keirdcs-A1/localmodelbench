// Imported first by every test file so tests never touch real results or a real Ollama.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import http from "node:http";
import path from "node:path";

const dir = mkdtempSync(path.join(tmpdir(), "localmodelbench-test-"));
process.env.LOCALMODELBENCH_RESULTS_DIR = dir;
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));

// Stub Ollama: chat replies after a short delay so run-lifecycle tests have a window to act in.
const CHAT_DELAY_MS = 150;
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
      return setTimeout(() => send(200, { message: { role: "assistant", content: "stub" }, done: true }), CHAT_DELAY_MS);
    }
    send(404, { error: "not found" });
  });
});
await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
stub.unref();
process.env.OLLAMA_HOST = `http://127.0.0.1:${stub.address().port}`;
