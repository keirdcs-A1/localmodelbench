/**
 * Minimal Ollama client. No dependencies.
 * Talks to the Ollama HTTP API on localhost:11434 by default.
 */

import http from "node:http";
import https from "node:https";

/**
 * A safety net for an answer that hangs. The real limit is tokens (see num_predict
 * below), which is the same on every computer, where a clock favours fast ones.
 */
export const ANSWER_TIMEOUT_MS = 30 * 60000;

function host() {
  return process.env.OLLAMA_HOST || "http://127.0.0.1:11434";
}

function endpoint(path) {
  return `${host().replace(/\/$/, "")}${path}`;
}

/** With onLine, each line of a streamed reply is handed over as it arrives. */
async function request(path, body, timeoutMs = 600000, onLine) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // Native HTTP has no fetch header deadline. Keep one deadline through body read.
    const url = new URL(endpoint(path));
    const client = url.protocol === "https:" ? https : http;
    const res = await new Promise((resolve, reject) => {
      const req = client.request(url, {
        method: body ? "POST" : "GET",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        signal: controller.signal,
      }, resolve);
      req.on("error", reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
    res.setEncoding("utf8");
    let text = "";
    const ok = res.statusCode >= 200 && res.statusCode < 300;
    for await (const chunk of res) {
      text += chunk;
      if (!ok || !onLine) continue;
      const lines = text.split("\n");
      text = lines.pop();
      for (const line of lines) if (line.trim()) onLine(JSON.parse(line));
    }
    if (ok && onLine) {
      if (text.trim()) onLine(JSON.parse(text));
      return {};
    }
    if (res.statusCode < 200 || res.statusCode >= 300) {
      const err = new Error(`Ollama ${path} returned ${res.statusCode}: ${text.slice(0, 400)}`);
      err.status = res.statusCode;
      throw err;
    }
    return text ? JSON.parse(text) : {};
  } catch (error) {
    // Cutting off a reply half way surfaces as a broken connection.
    if (controller.signal.aborted) error = Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Is Ollama reachable? Returns { ok, reason }. */
export async function ping() {
  try {
    await request("/api/tags", null, 4000);
    return { ok: true, host: host() };
  } catch (error) {
    return { ok: false, host: host(), reason: error.message };
  }
}

/** Every model installed locally. */
export async function listModels() {
  const data = await request("/api/tags", null, 15000);
  return (data.models ?? []).map((m) => ({
    digest: m.digest ?? null,
    name: m.name,
    size: m.size ?? 0,
    family: m.details?.family ?? null,
    parameterSize: m.details?.parameter_size ?? null,
    quantization: m.details?.quantization_level ?? null,
    modifiedAt: m.modified_at ?? null,
  }));
}

/** Model detail, including the Modelfile so we can find the FROM base. */
export async function showModel(name) {
  try {
    const data = await request("/api/show", { model: name }, 20000);
    const modelfile = data.modelfile ?? "";
    const fromMatch = modelfile.match(/^FROM\s+(.+)$/mi);
    let base = fromMatch ? fromMatch[1].trim() : null;
    // Ollama rewrites FROM to a blob path for derived models; ignore those.
    if (base && (base.startsWith("/") || base.includes("blobs/sha256"))) base = null;
    const systemMatch = modelfile.match(/^SYSTEM\s+(?:"""([\s\S]*?)"""|"(.*)"|(.*))$/mi);
    return {
      name,
      base,
      hasSystemPrompt: Boolean(data.system || systemMatch),
      systemPrompt: data.system ?? (systemMatch ? (systemMatch[1] ?? systemMatch[2] ?? systemMatch[3] ?? "").trim() : null),
      parameters: data.parameters ?? null,
      capabilities: data.capabilities ?? [],
      contextLength: data.model_info?.["general.context_length"]
        ?? data.model_info?.[`${data.details?.family}.context_length`]
        ?? null,
      parameterSize: data.details?.parameter_size ?? null,
      quantization: data.details?.quantization_level ?? null,
      family: data.details?.family ?? null,
    };
  } catch (error) {
    return { name, base: null, error: error.message, capabilities: [] };
  }
}

/**
 * Turn our effort label into the request field Ollama expects.
 * "default" omits the field entirely, which matters: on qwen3-family models an
 * explicit think:false has been observed to leak chain-of-thought into the
 * content channel, so "default" and "off" are genuinely different runs.
 */
function thinkField(effort) {
  switch (effort) {
    case "off": return { think: false };
    case "low": return { think: "low" };
    case "high": return { think: "high" };
    case "default":
    default: return {};
  }
}

/**
 * Streamed, so that when time runs out we still have what was written so far
 * and can say what the model was doing. A timeout throws with that as `partial`.
 */
async function streamChat(body, timeoutMs) {
  const message = { role: "assistant", content: "", thinking: "", tool_calls: [] };
  let last = {};
  let pieces = 0;
  try {
    await request("/api/chat", body, timeoutMs, (part) => {
      if (part.error) throw new Error(`Ollama stopped: ${part.error}`);
      message.content += part.message?.content ?? "";
      message.thinking += part.message?.thinking ?? "";
      message.tool_calls.push(...(part.message?.tool_calls ?? []));
      pieces += 1;
      last = part;
    });
  } catch (error) {
    if (error.name === "AbortError") {
      error.message = `ran out of time after ${Math.round(timeoutMs / 60000)} minutes`;
      error.partial = { content: message.content, thinking: message.thinking, tokens: pieces };
    }
    throw error;
  }
  if (!message.tool_calls.length) delete message.tool_calls;
  if (!message.thinking) delete message.thinking;
  return { ...last, message };
}

/**
 * One chat call. Returns the raw message plus timing and token counts.
 * Falls back gracefully when a model does not support the requested think level.
 */
export async function chat({
  model,
  messages,
  tools,
  effort = "default",
  temperature = 0.2,
  seed = 42,
  numCtx,
  keepAlive = -1,
  timeoutMs = 600000,
  maxTokens = Infinity,
}) {
  const body = {
    model,
    messages,
    stream: true,
    keep_alive: keepAlive,
    options: { temperature, seed },
    ...thinkField(effort),
  };
  if (numCtx) {
    body.options.num_ctx = numCtx;
    // Past the context size a model has lost the question, so stop it there.
    body.options.num_predict = Math.min(numCtx, maxTokens);
  } else if (maxTokens !== Infinity) body.options.num_predict = maxTokens;
  if (tools && tools.length) body.tools = tools;

  let data;
  let effortApplied = effort;
  try {
    data = await streamChat(body, timeoutMs);
  } catch (error) {
    const msg = String(error.message || "");
    // Older builds only accept a boolean; some models reject thinking entirely.
    if ((effort === "low" || effort === "high") && /think/i.test(msg)) {
      const retry = { ...body, think: true };
      try {
        data = await streamChat(retry, timeoutMs);
        effortApplied = "on";
      } catch (second) {
        if (/think|does not support/i.test(String(second.message || ""))) {
          const bare = { ...body };
          delete bare.think;
          data = await streamChat(bare, timeoutMs);
          effortApplied = "unsupported";
        } else {
          throw second;
        }
      }
    } else if (effort === "off" && /think|does not support/i.test(msg)) {
      const bare = { ...body };
      delete bare.think;
      data = await streamChat(bare, timeoutMs);
      effortApplied = "unsupported";
    } else {
      throw error;
    }
  }

  const message = data.message ?? {};
  const evalCount = data.eval_count ?? null;
  const evalDurationNs = data.eval_duration ?? null;
  return {
    content: message.content ?? "",
    thinking: message.thinking ?? null,
    toolCalls: (message.tool_calls ?? []).map((call) => ({
      name: call.function?.name ?? "",
      arguments: call.function?.arguments ?? {},
    })),
    raw: message,
    effortApplied,
    promptTokens: data.prompt_eval_count ?? null,
    completionTokens: evalCount,
    totalMs: data.total_duration ? Math.round(data.total_duration / 1e6) : null,
    loadMs: data.load_duration ? Math.round(data.load_duration / 1e6) : 0,
    promptEvalMs: data.prompt_eval_duration ? Math.round(data.prompt_eval_duration / 1e6) : null,
    evalMs: evalDurationNs ? Math.round(evalDurationNs / 1e6) : null,
    tokensPerSecond: evalCount && evalDurationNs ? Number((evalCount / (evalDurationNs / 1e9)).toFixed(2)) : null,
    doneReason: data.done_reason ?? null,
  };
}

/** Free the model's memory before the next model starts its part of the run. */
export async function unloadModel(model) {
  if (!model) return;
  await request("/api/generate", { model, prompt: "", stream: false, keep_alive: 0 }, 60000);
}
