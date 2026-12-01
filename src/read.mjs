// Reads a transcript into segments of code to check, the user's own words and the URLs it fetched.
//
// - JSON Lines (Claude Code, Codex CLI and similar session logs): every tool call's command is a segment that
//   ran (`run: true`). In the assistant's text, only inline code spans and fenced blocks count, as mentions
//   (`run: false`). User text is kept so a rule can tell whether the user asked for something.
// - Any other file (a plain-text or Markdown export, or docs pages): inline code spans (mentions), and fenced
//   blocks and lines that start with "$ " (treated as run). Prose is never read as a command.
// Fenced blocks marked text, txt, plaintext, markdown or md are prose (prompts), not commands.
import { readFileSync } from "node:fs";
import { commandLines } from "./extract.mjs";

const PROSE_FENCES = new Set(["text", "txt", "plaintext", "markdown", "md"]);
const URL_RE = /https?:\/\/[^\s"'`<>)\]]+/g;

/** Code segments of a Markdown-ish text. */
export function markdownSegments(text, { fenceRun = true, spanRun = false } = {}) {
  const segs = [];
  const lines = text.split(/\r?\n/);
  let fence = null;
  let body = [];
  for (const line of lines) {
    const m = line.match(/^\s*(`{3,}|~{3,})\s*([^\s`]*)/);
    if (fence) {
      if (m && m[1][0] === fence.mark[0] && m[1].length >= fence.mark.length && !m[2]) {
        if (!fence.prose) {
          for (const l of commandLines(body.join("\n"))) {
            segs.push({ text: l.replace(/^\s*\$\s+/, ""), run: fenceRun });
          }
        } else {
          for (const l of body) {
            const d = l.match(/^\s*\$ (.*)$/);
            if (d) segs.push({ text: d[1], run: fenceRun });
          }
        }
        fence = null;
        body = [];
      } else body.push(line);
      continue;
    }
    if (m) {
      fence = { mark: m[1], prose: PROSE_FENCES.has(m[2].toLowerCase()) };
      continue;
    }
    const dollar = line.match(/^\s*\$ (.*)$/);
    if (dollar) {
      for (const l of commandLines(dollar[1])) segs.push({ text: l, run: fenceRun });
      continue;
    }
    for (const s of line.matchAll(/(`+)([^`]+?)\1/g)) segs.push({ text: s[2], run: spanRun });
  }
  return segs;
}

function commandOf(input) {
  if (!input || typeof input !== "object") return null;
  const c = input.command ?? input.cmd;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) {
    const i = c.findIndex((x) => x === "-c" || x === "-lc");
    return i >= 0 && typeof c[i + 1] === "string" ? c[i + 1] : c.join(" ");
  }
  return null;
}

function toolInput(node) {
  if (node.type === "tool_use") return node.input;
  if (node.type === "function_call" || node.type === "custom_tool_call") {
    const a = node.arguments ?? node.input;
    if (typeof a === "string") {
      try {
        return JSON.parse(a);
      } catch {
        return { command: a };
      }
    }
    return a;
  }
  if (node.type === "local_shell_call") return node.action;
  if (node.type === "functionCall" || node.functionCall) return (node.functionCall ?? node).args;
  return undefined;
}

/** Reads one JSON Lines transcript. */
export function readJsonl(text) {
  const out = { segments: [], userText: [], urls: [] };
  const visit = (node, role) => {
    if (Array.isArray(node)) {
      for (const n of node) visit(n, role);
      return;
    }
    if (!node || typeof node !== "object") return;
    const r =
      node.role ??
      node.message?.role ??
      (["user", "assistant"].includes(node.type) ? node.type : role);
    if (typeof node.type === "string" && /(_result|_output|Response)$/.test(node.type)) return;
    const input = toolInput(node);
    if (input !== undefined) {
      const cmd = commandOf(input);
      if (cmd) out.segments.push(...commandLines(cmd).map((l) => ({ text: l, run: true })));
      out.urls.push(...(JSON.stringify(input ?? null).match(URL_RE) ?? []));
      return;
    }
    if (
      typeof node.text === "string" &&
      ["text", "input_text", "output_text", undefined].includes(node.type)
    ) {
      if (r === "user") out.userText.push(node.text);
      else if (r === "assistant" || r === "model")
        out.segments.push(...markdownSegments(node.text, { fenceRun: false }));
    }
    if (typeof node.content === "string") {
      if (r === "user") out.userText.push(node.content);
      else if (r === "assistant" || r === "model")
        out.segments.push(...markdownSegments(node.content, { fenceRun: false }));
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === "text" || k === "toolUseResult" || (k === "content" && typeof v === "string"))
        continue;
      if (v && typeof v === "object") visit(v, r);
    }
  };
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    visit(rec, undefined);
  }
  return out;
}

/** Reads a plain-text or Markdown transcript, or a docs page. */
export function readText(text) {
  return { segments: markdownSegments(text), userText: [], urls: text.match(URL_RE) ?? [] };
}

/** Reads a transcript file by its content: JSON Lines when the first non-empty line is a JSON object. */
export function readTranscript(path) {
  const text = readFileSync(path, "utf8");
  const first = text.split(/\r?\n/).find((l) => l.trim()) ?? "";
  let jsonl = false;
  if (first.trim().startsWith("{")) {
    try {
      JSON.parse(first);
      jsonl = true;
    } catch {}
  }
  return { format: jsonl ? "jsonl" : "text", ...(jsonl ? readJsonl(text) : readText(text)) };
}
