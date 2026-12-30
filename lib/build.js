/** Asking a model for a single web page, and asking it to fix one. */

export const BUILD_SYSTEM =
  "You are a careful web developer. Reply with one complete HTML document in a single ```html code block, " +
  "with all CSS and JavaScript inline. No external files, libraries, fonts, images or network requests: they are blocked.";

/** A long page can take a while, so builds get longer than other answers. */
export const BUILD_TIMEOUT_MS = 30 * 60000;
export const MAX_FIX_ROUNDS = 3;

export function extractHtml(reply) {
  const text = String(reply ?? "");
  const fenced = [...text.matchAll(/```(?:html)?\s*\n([\s\S]*?)```/gi)].map((m) => m[1]).filter((code) => /<\w/.test(code));
  if (fenced.length) return fenced.sort((a, b) => b.length - a.length)[0].trim();
  const bare = text.match(/(<!doctype html|<html)[\s\S]*<\/html>/i);
  return bare ? bare[0] : "";
}

/** The messages for one fix round: the task, the last page, and what was wrong with it. */
export function fixMessages(prompt, html, errors = [], failed = []) {
  const problems = [];
  if (errors.length) problems.push(`Error messages when the page ran:\n${errors.map((e) => `- ${e}`).join("\n")}`);
  if (failed.length) problems.push(`A person using the page answered "no" to:\n${failed.map((q) => `- ${q}`).join("\n")}`);
  return [
    { role: "system", content: BUILD_SYSTEM },
    { role: "user", content: prompt },
    { role: "assistant", content: `\`\`\`html\n${html}\n\`\`\`` },
    { role: "user", content: `${problems.join("\n\n")}\n\nFix these and reply with the whole corrected document.` },
  ];
}

/** The newest version of a built page. */
export const latest = (result) => result.fixes?.at(-1) ?? result;
