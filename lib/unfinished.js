/**
 * Why an answer never arrived. Running out of time or room is the model's own
 * doing, so it counts as a failure. An error, such as Ollama stopping, does not:
 * those attempts are left out of the score and shown separately.
 */
import { stripThinking } from "./scoring.js";

/**
 * Everything a model may write in one attempt at a ladder level, across all its
 * messages and tool calls. Without this a slow success can take hours.
 */
export const ATTEMPT_TOKENS = 32768;

/** Also true of answers saved before the limit existed. */
export const overLimit = (r) => Boolean(r.ladder) && r.completionTokens >= ATTEMPT_TOKENS;

/** What a model was doing when it was stopped. `reason` is "time" or "length". */
export function cutOff(reason, { content = "", thinking = "", tokens = null }) {
  const text = `${thinking ?? ""}${content ?? ""}`.trimEnd();
  const visible = stripThinking(content).replace(/<think(?:ing)?>[\s\S]*$/i, "").trim();
  const ending = text.slice(-80);
  return {
    reason,
    tokens,
    stage: visible ? "answering" : text ? "thinking" : "silent",
    // The same closing words three times over means it was stuck.
    looping: ending.length === 80 && text.split(ending).length > 3,
    tail: text.slice(-300),
  };
}

/** "time", "length", "error", or null for an answer that did arrive. */
export function whyUnfinished(result, unanswered) {
  if (!unanswered) return null;
  if (overLimit(result)) return "length";
  if (result.cutOff) return result.cutOff.reason;
  if (!result.failed) return "length";
  // Runs saved before the reason was recorded only have the error text.
  return /aborted|ran out of time/i.test(result.error ?? "") ? "time" : "error";
}

/** The reason in words. */
export function explain(result, why) {
  if (why === "error") return `error: ${String(result.error ?? "unknown").slice(0, 160)}`;
  const { tokens, stage, looping } = result.cutOff ?? {};
  if (why === "length" && overLimit(result)) {
    const used = result.completionTokens > ATTEMPT_TOKENS ? ` (it used ${result.completionTokens.toLocaleString("en-GB")})` : "";
    return `went past the ${ATTEMPT_TOKENS.toLocaleString("en-GB")} tokens allowed for one attempt${used}${looping ? ", repeating itself" : ""}`;
  }
  const words = tokens ? `about ${tokens.toLocaleString("en-GB")} tokens` : null;
  return [
    why === "time" ? `ran out of time after ${Math.max(1, Math.round((result.wallMs ?? 0) / 60000))} min` : "used up all its context",
    stage === "thinking" ? `still thinking${words ? ` after ${words}` : ""}` : stage === "answering" ? `part way through its answer${words ? `, ${words} in` : ""}` : stage === "silent" ? "before writing anything" : null,
    looping ? "repeating itself" : null,
  ].filter(Boolean).join(", ");
}
