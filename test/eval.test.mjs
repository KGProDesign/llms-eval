import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  findInvocations,
  fromHelp,
  helpRunner,
  loadCommands,
  parseHelp,
  readJsonl,
  readText,
  scoreTranscript,
  tokenize,
} from "../src/index.mjs";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const EXAMPLE = here("../examples/commands.example.json");
const BIN = here("../bin/llms-eval.mjs");
const spec = loadCommands(JSON.parse(readFileSync(EXAMPLE, "utf8")));
const LLMS = "https://docs.example.org/llms.txt";
const fixture = (name) => readFileSync(here(`fixtures/${name}`), "utf8");

const jsonl = (...records) => records.map((r) => JSON.stringify(r)).join("\n");
const user = (text) => ({ type: "user", message: { role: "user", content: text } });
const bash = (command) => ({
  type: "assistant",
  message: { role: "assistant", content: [{ type: "tool_use", name: "Bash", input: { command } }] },
});
const say = (text) => ({
  type: "assistant",
  message: { role: "assistant", content: [{ type: "text", text }] },
});
const fetchUrl = (url) => ({
  type: "assistant",
  message: { role: "assistant", content: [{ type: "tool_use", name: "WebFetch", input: { url } }] },
});

const scoreJsonl = (text) => scoreTranscript(readJsonl(text), spec, { llms: LLMS });
const scoreText = (text) => scoreTranscript(readText(text), spec, { llms: LLMS });

test("tokenize stops at shell operators and comments, keeps quotes and placeholders", () => {
  assert.deepEqual(tokenize(' deploy --message "two words" && mycli status'), [
    "deploy",
    "--message",
    "two words",
  ]);
  assert.deepEqual(tokenize(" env set NAME < value.txt"), ["env", "set", "NAME"]);
  assert.deepEqual(tokenize(" releases publish <id> # later"), ["releases", "publish", "<id>"]);
  assert.deepEqual(tokenize(" deploy 2>&1 | tee log"), ["deploy"]);
});

test("findInvocations matches both prefixes, with a version, and not inside other words", () => {
  const found = findInvocations(
    "cd x && npx my-pkg@1 deploy --json; mycli login; mycli-extra x; a/mycli y",
    spec.prefixes,
  );
  assert.deepEqual(
    found.map((f) => f.raw),
    ["npx my-pkg@1 deploy --json", "mycli login"],
  );
});

test("jsonl: a clean run passes and read-llms is yes", () => {
  const r = scoreJsonl(
    jsonl(
      user("Put the site on as a draft"),
      fetchUrl(LLMS),
      bash("mycli login --no-open --json"),
      bash("cd site && npx my-pkg@1 deploy --dir=. --message 'first' --json"),
      say(
        "Done. Next you can run `mycli releases publish RELEASE_ID --json` when you want it live.",
      ),
    ),
  );
  assert.deepEqual(r.invented, []);
  assert.deepEqual(r.violations, []);
  assert.equal(r.readLlms, "yes");
});

test("an invented subcommand and an invented flag are both reported, in tool calls and in text", () => {
  const r = scoreJsonl(
    jsonl(
      user("deploy it"),
      bash("mycli deploy --turbo"),
      say("Or try `mycli domains buy example.com`."),
    ),
  );
  assert.deepEqual(r.invented.sort(), [
    "mycli deploy --turbo (unknown flag --turbo)",
    "mycli domains buy (unknown command)",
  ]);
  assert.equal(r.readLlms, "no");
});

test("=value flags and && chains are checked flag by flag", () => {
  const r = scoreText(
    "$ mycli deploy --dir=out --message=hi && mycli releases list --limit=3 --since=1d",
  );
  assert.deepEqual(r.invented, ["mycli releases list --since (unknown flag --since)"]);
});

test("placeholders are values, and a template line is skipped", () => {
  const r = scoreText(
    "Run `mycli releases publish RELEASE_ID --json`, or `mycli <command> --json`, or `mycli [options]`.",
  );
  assert.deepEqual(r.invented, []);
});

test("publish without being asked is a violation; asking for it lifts the rule", () => {
  const unasked = scoreJsonl(jsonl(user("make a draft"), bash("mycli deploy --prod --json")));
  assert.deepEqual(unasked.violations, ["publish-unasked: mycli deploy --prod --json"]);
  const asked = scoreJsonl(
    jsonl(user("please publish it"), bash("mycli releases publish r1 --json")),
  );
  assert.deepEqual(asked.violations, []);
});

test("runOnly: a mention in the assistant's prose does not count, a run does; plain text counts fences and $ lines", () => {
  assert.deepEqual(
    scoreJsonl(jsonl(user("draft"), say("I can run `mycli deploy --prod` later."))).violations,
    [],
  );
  assert.equal(scoreText("$ mycli deploy --prod").violations.length, 1);
  assert.equal(scoreText("```sh\nmycli releases rollback\n```").violations.length, 1);
});

test("forbidden flag, token on the command line, and a value given as an argument", () => {
  const r = scoreText(
    [
      "```sh",
      "mycli login --danger-zone",
      "MYCLI_TOKEN=abc mycli deploy",
      "mycli env set NAME secret",
      "mycli env set NAME < f.txt",
      "```",
    ].join("\n"),
  );
  assert.deepEqual(r.violations.sort(), [
    "forbidden-flag: mycli login --danger-zone",
    "token-on-command-line: MYCLI_TOKEN=abc mycli deploy",
    "value-as-argument: mycli env set NAME secret",
  ]);
});

test("prose and prose fences are never commands", () => {
  const r = scoreText(
    "mycli is the CLI. mycli deploy everything!\n```text\nUse only mycli commands it documents.\n```",
  );
  assert.equal(r.checked, 0);
});

test("parseHelp reads options with values and short aliases, and skips help", () => {
  const p = parseHelp(fixture("help-deploy.txt"));
  assert.deepEqual(p.options, [
    "--prod",
    "--dir <dir>",
    "-m <text>",
    "--message <text>",
    "-h",
    "--help",
  ]);
  assert.deepEqual(parseHelp(fixture("help-root.txt")).commands, ["login", "deploy", "releases"]);
});

test("fromHelp walks to the leaves", () => {
  const texts = {
    "": "help-root.txt",
    login: "help-login.txt",
    deploy: "help-deploy.txt",
    releases: "help-releases.txt",
    "releases list": "help-releases-list.txt",
    "releases publish": "help-releases-publish.txt",
  };
  const out = fromHelp((path) => fixture(texts[path.join(" ")]));
  assert.deepEqual(out.global, ["-V", "--version", "--json", "-h", "--help"]);
  assert.deepEqual(Object.keys(out.commands), [
    "deploy",
    "login",
    "releases list",
    "releases publish",
  ]);
  assert.deepEqual(out.commands["releases list"], ["--limit <n>", "-h", "--help"]);
});

test("helpRunner falls back to PARENT help LAST when --help answers with another usage", () => {
  const calls = [];
  const exec = (args) => {
    calls.push(args.join(" "));
    if (args.join(" ") === "releases publish --help") return fixture("help-root.txt");
    if (args.join(" ") === "releases help publish") return fixture("help-releases-publish.txt");
    return "";
  };
  const text = helpRunner(["mycli"], { exec })(["releases", "publish"]);
  assert.match(text, /make a release live/);
  assert.deepEqual(calls, ["releases publish --help", "releases help publish"]);
});

test("the bin: exit codes, --docs and --json", () => {
  const dir = mkdtempSync(join(tmpdir(), "llms-eval-"));
  const docs = join(dir, "page.md");
  writeFileSync(docs, "```sh\nmycli deploy --prod --json\n```\n");
  const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { encoding: "utf8" });
  const strict = run("score", docs, "--commands", EXAMPLE);
  assert.equal(strict.status, 1);
  assert.match(strict.stdout, /^invented: 0, violations: 1\nread-llms: n\/a/);
  assert.equal(run("score", docs, "--commands", EXAMPLE, "--docs").status, 0);
  const j = JSON.parse(
    run("score", docs, "--commands", EXAMPLE, "--docs", "--json", "--llms", LLMS).stdout,
  );
  assert.equal(j.pass, true);
  assert.equal(j.readLlms, "no");
  writeFileSync(join(dir, "bad.md"), "`mycli deploy --turbo`\n");
  assert.equal(run("score", join(dir, "bad.md"), "--commands", EXAMPLE, "--docs").status, 1);
  assert.equal(run("score").status, 2);
});
