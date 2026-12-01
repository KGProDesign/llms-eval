// Builds the commands part of commands.json from a commander-style `--help`: the root's options are `global`,
// and every leaf command (one with no subcommands) maps to its options. The `help` command is skipped.
import { execFileSync } from "node:child_process";

/** The usage line after the program name, such as "env set [options] <name>". */
export function usageOf(text) {
  const m = text.match(/^Usage:\s+\S+\s*(.*)$/m);
  return m ? m[1].trim() : "";
}

/** { options: ["--dir <dir>", "-h", "--help"], commands: ["list", "publish"] } of one help text. */
export function parseHelp(text) {
  const options = [];
  const commands = [];
  let section = null;
  for (const line of text.split(/\r?\n/)) {
    const head = line.match(/^([A-Z][A-Za-z ]*):\s*$/);
    if (head) {
      section = head[1].toLowerCase();
      continue;
    }
    if (section === "options") {
      const m = line.match(/^\s+(-\S.*?)(?=\s{2,}|$)/);
      if (!m) continue;
      const parts = m[1].split(/,\s*/);
      const value = parts.at(-1).match(/\s+(\S.*)$/)?.[1];
      for (const p of parts) {
        const name = p.trim().split(/\s+/)[0];
        options.push(value ? `${name} ${value}` : name);
      }
    } else if (section === "commands") {
      const m = line.match(/^ {2}(\S+)/);
      if (m && m[1] !== "help") commands.push(m[1]);
    }
  }
  return { options, commands };
}

/**
 * Walks the help tree. `runHelp(path)` returns the help text of a command path ([] for the root).
 * Returns { global, commands } with the command keys sorted.
 */
export function fromHelp(runHelp, { maxDepth = 4 } = {}) {
  const root = parseHelp(runHelp([]));
  const commands = {};
  const walk = (path, parsed, depth) => {
    for (const name of parsed.commands) {
      const p = [...path, name];
      const sub = parseHelp(runHelp(p));
      if (sub.commands.length && depth < maxDepth) walk(p, sub, depth + 1);
      else commands[p.join(" ")] = sub.options;
    }
  };
  walk([], root, 1);
  const sorted = Object.fromEntries(
    Object.keys(commands)
      .sort()
      .map((k) => [k, commands[k]]),
  );
  return { global: root.options, commands: sorted };
}

/**
 * A runHelp for a real program, such as ["node", "dist/index.js"]. It tries `PATH --help`, then
 * `PARENT help LAST`, and keeps the first answer whose usage line names the path.
 */
export function helpRunner(argv, { exec } = {}) {
  const run =
    exec ??
    ((args) =>
      execFileSync(argv[0], [...argv.slice(1), ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }));
  return (path) => {
    const tries = [[...path, "--help"]];
    if (path.length) tries.push([...path.slice(0, -1), "help", path.at(-1)]);
    for (const args of tries) {
      let text;
      try {
        text = run(args);
      } catch (e) {
        text = `${e.stdout ?? ""}`;
      }
      if (!path.length || usageOf(text).startsWith(path.join(" "))) return text;
    }
    throw new Error(`no help found for "${path.join(" ")}"`);
  };
}
