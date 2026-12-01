// The llms-eval command line. `run(argv, io)` returns the exit code, so wrappers and tests can call it.
//
//   llms-eval score TRANSCRIPT --commands FILE [--llms URL] [--docs] [--json]
//   llms-eval commands --from-help "CMD" [--base FILE] [--out FILE] [--check FILE]
//
// Exit codes: 0 pass (or written, or no drift), 1 findings (or drift), 2 usage error.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fromHelp, helpRunner } from "./from-help.mjs";
import { formatResult, score } from "./score.mjs";

export const USAGE = [
  "usage: llms-eval score TRANSCRIPT --commands FILE [--llms URL] [--docs] [--json]",
  '       llms-eval commands --from-help "CMD" [--base FILE] [--out FILE] [--check FILE]',
].join("\n");

const VALUE_OPTS = new Set(["--commands", "--llms", "--from-help", "--base", "--out", "--check"]);

export function parseArgs(argv) {
  const opts = {};
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (VALUE_OPTS.has(a)) {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      opts[a.slice(2)] = argv[++i];
    } else if (a === "--docs" || a === "--json") opts[a.slice(2)] = true;
    else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else pos.push(a);
  }
  return { opts, pos };
}

/** Puts generated global and commands into a base object, keeping its other keys and their order. */
export function merge(base, generated) {
  const out = { ...base };
  out.global = generated.global;
  out.commands = generated.commands;
  return out;
}

export const stringify = (obj) => `${JSON.stringify(obj, null, 2)}\n`;

export function run(
  argv,
  io = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) },
) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    io.err(`${e.message}\n${USAGE}\n`);
    return 2;
  }
  const { opts, pos } = parsed;
  const [cmd, file] = pos;
  if (cmd === "score") {
    if (!file || !opts.commands) {
      io.err(`${USAGE}\n`);
      return 2;
    }
    if (!existsSync(file)) {
      io.err(`no such file: ${file}\n`);
      return 2;
    }
    let r;
    try {
      r = score(file, { commands: opts.commands, llms: opts.llms, docs: Boolean(opts.docs) });
    } catch (e) {
      io.err(`${e.message}\n`);
      return 2;
    }
    io.out(opts.json ? stringify(r) : `${formatResult(r)}\n`);
    return r.pass ? 0 : 1;
  }
  if (cmd === "commands") {
    if (!opts["from-help"]) {
      io.err(`${USAGE}\n`);
      return 2;
    }
    const baseFile = opts.base ?? opts.check;
    const base = baseFile && existsSync(baseFile) ? JSON.parse(readFileSync(baseFile, "utf8")) : {};
    let generated;
    try {
      generated = fromHelp(helpRunner(opts["from-help"].trim().split(/\s+/)));
    } catch (e) {
      io.err(`${e.message}\n`);
      return 1;
    }
    const text = stringify(merge(base, generated));
    if (opts.check) {
      const same = existsSync(opts.check) && readFileSync(opts.check, "utf8") === text;
      if (!same) io.err(`drift: ${opts.check}\n`);
      return same ? 0 : 1;
    }
    if (opts.out) writeFileSync(opts.out, text);
    else io.out(text);
    return 0;
  }
  io.err(`${USAGE}\n`);
  return 2;
}
