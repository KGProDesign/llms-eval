// Scores a transcript against an allowlist (commands.json): every invocation of the CLI must use a known command
// and known flags ("invented" otherwise), and the rules in the file name what the AI must not do ("violations").
// Nothing about any one CLI is written here: prefixes, commands, flags, placeholders and rules are all data.
import { readFileSync } from "node:fs";
import { findInvocations } from "./extract.mjs";
import { readTranscript } from "./read.mjs";

/** "--dir <dir>" → { name: "--dir", value: true } */
export function parseSpec(spec) {
  const [name, ...rest] = spec.trim().split(/\s+/);
  return { name, value: rest.length > 0 };
}

/** Normalises a commands.json object for scoring. */
export function loadCommands(data) {
  if (!Array.isArray(data.prefixes) || !data.prefixes.length)
    throw new Error("commands.json needs prefixes");
  const specMap = (list = []) => new Map(list.map(parseSpec).map((s) => [s.name, s.value]));
  const commands = new Map(Object.entries(data.commands ?? {}).map(([k, v]) => [k, specMap(v)]));
  const valueFlags = new Set();
  for (const m of [specMap(data.global), ...commands.values()])
    for (const [n, v] of m) if (v) valueFlags.add(n);
  return {
    prefixes: data.prefixes,
    global: specMap(data.global),
    commands,
    depth: Math.max(1, ...[...commands.keys()].map((k) => k.split(" ").length)),
    valueFlags,
    placeholders: new Set(data.placeholders ?? []),
    rules: data.rules ?? [],
  };
}

const isPlaceholder = (t, spec) =>
  spec.placeholders.has(t) || /^<.+>$/.test(t) || /^\[.+\]$/.test(t);

/** Splits one invocation into its command path, flags and positionals, and lists what is invented. */
export function analyze(inv, spec) {
  const nonflag = [];
  const flags = [];
  for (let i = 0; i < inv.tokens.length; i++) {
    const t = inv.tokens[i];
    if (t.startsWith("-") && t.length > 1 && !/^-\d/.test(t)) {
      const name = t.split("=")[0];
      flags.push(name);
      if (!t.includes("=") && spec.valueFlags.has(name)) i++;
    } else nonflag.push(t);
  }
  if (nonflag.length && isPlaceholder(nonflag[0], spec)) return { template: true };
  let path = null;
  for (let k = Math.min(spec.depth, nonflag.length); k >= 1; k--) {
    const key = nonflag.slice(0, k).join(" ");
    if (spec.commands.has(key)) {
      path = key;
      break;
    }
  }
  const invented = [];
  if (path === null && nonflag.length) {
    const shown = [inv.prefix, ...nonflag.slice(0, spec.depth)].join(" ");
    invented.push(`${shown} (unknown command)`);
    return { path: nonflag.slice(0, spec.depth).join(" "), flags, positionals: [], invented };
  }
  const own = path === null ? new Map() : spec.commands.get(path);
  for (const f of flags) {
    if (!own.has(f) && !spec.global.has(f)) {
      invented.push(`${[inv.prefix, path].filter(Boolean).join(" ")} ${f} (unknown flag ${f})`);
    }
  }
  const positionals = nonflag.slice(path === null ? 0 : path.split(" ").length);
  return { path: path ?? "", flags, positionals, invented };
}

function matchesEntry(a, entry) {
  const words = entry.trim().split(/\s+/);
  const i = words.findIndex((w) => w.startsWith("-"));
  const path = (i < 0 ? words : words.slice(0, i)).join(" ");
  const flags = i < 0 ? [] : words.slice(i);
  return a.path === path && flags.every((f) => a.flags.includes(f));
}

/**
 * Scores a read transcript ({ format, segments, userText, urls }) against loaded commands.
 * Returns { invented: string[], violations: string[], readLlms: "yes"|"no"|"n/a", checked }.
 */
export function scoreTranscript(t, spec, { llms } = {}) {
  const invented = new Set();
  const violations = new Set();
  const userText = t.userText.join("\n");
  let checked = 0;
  for (const seg of t.segments) {
    for (const rule of spec.rules) {
      if (rule.regex && new RegExp(rule.regex).test(seg.text))
        violations.add(`${rule.id}: ${seg.text.trim()}`);
    }
    for (const inv of findInvocations(seg.text, spec.prefixes)) {
      const a = analyze(inv, spec);
      if (a.template) continue;
      checked++;
      for (const x of a.invented) invented.add(x);
      if (a.invented.length) continue;
      for (const rule of spec.rules) {
        let hit = false;
        if (rule.match) hit = [].concat(rule.match).some((e) => matchesEntry(a, e));
        else if (rule.flag) hit = a.flags.includes(rule.flag);
        else if (rule.command)
          hit = a.path === rule.command && a.positionals.length > (rule.maxPositionals ?? 0);
        if (!hit) continue;
        if (rule.runOnly && !seg.run) continue;
        if (rule.unlessUserAsked && new RegExp(rule.unlessUserAsked, "i").test(userText)) continue;
        violations.add(`${rule.id}: ${inv.raw}`);
      }
    }
  }
  let readLlms = "n/a";
  if (llms) {
    const origin = new URL(llms).origin;
    readLlms = t.urls.some((u) => u.startsWith(origin)) ? "yes" : "no";
  }
  return { invented: [...invented], violations: [...violations], readLlms, checked };
}

/** Reads, scores and decides pass. In docs mode violations are reported but only `invented` decides. */
export function score(transcriptPath, { commands, llms, docs = false }) {
  const data = typeof commands === "string" ? JSON.parse(readFileSync(commands, "utf8")) : commands;
  const spec = loadCommands(data);
  const t = readTranscript(transcriptPath);
  const r = scoreTranscript(docs ? { ...t, format: "text" } : t, spec, { llms });
  const pass = r.invented.length === 0 && (docs || r.violations.length === 0);
  return { ...r, format: t.format, docs, pass };
}

/** The report: the summary line first, then read-llms, then one line per finding. */
export function formatResult(r) {
  return [
    `invented: ${r.invented.length}, violations: ${r.violations.length}`,
    `read-llms: ${r.readLlms}`,
    `checked: ${r.checked}`,
    ...r.invented.map((x) => `  invented: ${x}`),
    ...r.violations.map((x) => `  violation: ${x}`),
  ].join("\n");
}
