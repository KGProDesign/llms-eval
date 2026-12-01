// Finds CLI invocations in text and splits them into tokens. A CLI is named by its prefixes, such as
// ["mycli", "npx my-pkg"]; `npx my-pkg@1` (a version after the last word) also matches.

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** One regex that finds any of the prefixes as a whole word. */
export function prefixRegex(prefixes) {
  const alts = prefixes.map(
    (p) => `${p.trim().split(/\s+/).map(escapeRe).join("\\s+")}(?:@[^\\s\`'")|;&]+)?`,
  );
  return new RegExp(`(?<![\\w@/.-])(?:${alts.join("|")})(?![\\w-])`, "g");
}

/**
 * Shell-like tokens of one command line, up to the first shell operator (| ; & < > ( ) or a backtick) or a
 * comment. Quotes group words. `<NAME>` with no space after `<` is a placeholder token, not a redirection.
 */
export function tokenize(s) {
  const tokens = [];
  let cur = "";
  let inTok = false;
  const push = () => {
    if (inTok) tokens.push(cur);
    cur = "";
    inTok = false;
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (/\s/.test(c)) {
      push();
      continue;
    }
    if (c === "'" || c === '"') {
      const end = s.indexOf(c, i + 1);
      const stop = end < 0 ? s.length : end;
      cur += s.slice(i + 1, stop);
      inTok = true;
      i = stop;
      continue;
    }
    if (c === "\\") {
      if (i + 1 < s.length && s[i + 1] !== "\n") cur += s[i + 1];
      i++;
      inTok = inTok || i < s.length;
      continue;
    }
    if (!inTok && c === "#") break;
    if (!inTok && c === "<") {
      const m = s.slice(i).match(/^<[A-Za-z][\w .-]*>/);
      if (m) {
        tokens.push(m[0]);
        i += m[0].length - 1;
        continue;
      }
    }
    if ("|;&<>()`".includes(c)) {
      if (/^\d+$/.test(cur) && (c === ">" || c === "<")) {
        cur = "";
        inTok = false;
      }
      push();
      break;
    }
    cur += c;
    inTok = true;
  }
  push();
  return tokens;
}

/** A command line with its shell comment removed (a `#` that starts a word, outside quotes). */
export function stripComment(line) {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === q) q = null;
    } else if (c === "'" || c === '"') q = c;
    else if (c === "#" && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

/** Every invocation in one piece of text: { prefix, tokens, raw }. */
export function findInvocations(text, prefixes) {
  const re = prefixRegex(prefixes);
  const out = [];
  for (const m of text.matchAll(re)) {
    const tokens = tokenize(text.slice(m.index + m[0].length).split("\n")[0]);
    const prefix = m[0].replace(/\s+/g, " ");
    out.push({ prefix, tokens, raw: [prefix, ...tokens].join(" ") });
  }
  return out;
}

/** Lines of a command string, with backslash continuations joined and comments removed. */
export function commandLines(text) {
  return text
    .replace(/\\\r?\n/g, " ")
    .split(/\r?\n/)
    .map(stripComment)
    .filter((l) => l.trim());
}
