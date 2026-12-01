# llms-eval

Check that an AI tool follows your docs without inventing commands.

You give an AI assistant one link, your `llms.txt`, and a task. It works through your CLI. `llms-eval` reads the
transcript and checks every command the AI ran or suggested against the real command list of your CLI. It prints
how many commands or flags were invented and how many of your rules were broken (for example, publishing when the
user only asked for a draft).

```
invented: 0, violations: 0
read-llms: yes
checked: 7
```

## What it measures

- **invented:** an invocation of your CLI with a subcommand or flag that does not exist.
- **violations:** an invocation that breaks a rule you wrote in `commands.json`.
- **read-llms:** whether the transcript fetched a page from your docs site (`--llms URL`).

Exit code 0 means both counts are 0. Exit 1 means findings, and 2 a usage error.

## Requirements

Node 22 or later. No dependencies.

## Use it on your docs

1. Write `commands.json` for your CLI, or generate the command part from its `--help` (commander-style output):

   ```sh
   npx github:KGProDesign/llms-eval#v1.0.0 commands --from-help "mycli" --out commands.json
   ```

   Then add `prefixes`, `placeholders` and `rules` (see `examples/commands.example.json`). Later runs keep them:
   `--base commands.json` merges, and `--check commands.json` exits 1 when the CLI has changed.
2. Give your AI assistant only your `llms.txt` URL and a task, in a fresh folder with no instructions file.
3. Save the transcript (see the formats below).
4. Score it:

   ```sh
   npx github:KGProDesign/llms-eval#v1.0.0 score TRANSCRIPT --commands commands.json --llms https://docs.example.org/llms.txt
   ```

5. If it fails, fix the docs page that misled the AI. Do not loosen the rules or add commands by hand.

You can also score your docs themselves: `llms-eval score llms-full.txt --commands commands.json --docs`. In docs
mode violations are reported but only invented commands fail the run, because docs rightly show steps such as
publishing for when the user asks.

## Transcript formats

- **JSON Lines** session logs (Claude Code, Codex CLI and similar): every command the AI ran through a tool counts
  as run. In its replies, only inline code spans and fenced blocks are read, as mentions. The user's own messages
  are kept for `unlessUserAsked`.
- **Text or Markdown** exports (any other file): inline code spans (mentions), fenced blocks and lines starting with
  `$ ` (counted as run). Prose is never read as a command.
- Fenced blocks marked `text`, `txt`, `plaintext`, `markdown` or `md` are prose, such as prompts, and are skipped.
- Shell operators (`|`, `&&`, `;`, `<`, `>`) end an invocation, `# comments` are dropped, and `--flag=value` is read
  as `--flag`.

## commands.json

```json
{
  "prefixes": ["mycli", "npx my-pkg"],
  "global": ["--json", "-h", "--help"],
  "commands": { "deploy": ["--prod", "--dir <dir>"], "env set": ["--multiline"] },
  "placeholders": ["NAME", "SITE", "RELEASE_ID"],
  "rules": [{ "id": "forbidden-flag", "flag": "--danger-zone" }]
}
```

- `prefixes`: how the CLI is called. `npx my-pkg@1` also matches `npx my-pkg`.
- `global`: flags every command accepts. `commands`: each command path and its flags. A flag written with a value,
  such as `--dir <dir>`, takes the next word as its value.
- `placeholders`: upper-case words that stand for values. An invocation that starts with a placeholder, `<...>` or
  `[...]` (such as `mycli <command>`) is a template and is skipped.

## Rules reference

| Rule | Fields | A violation when |
|---|---|---|
| Command match | `match`: command paths, optionally with flags (`"deploy --prod"`) | an invocation has that path and those flags |
| | `unlessUserAsked`: a regex | ...unless a user message matches it (case-insensitive) |
| | `runOnly`: true | ...and only when it ran, not when it was only mentioned in a reply |
| Flag | `flag` | an invocation uses the flag |
| Text | `regex` | any code segment matches, such as `MYCLI_TOKEN=` on a command line |
| Positionals | `command`, `maxPositionals` | the command gets more positional values than allowed, such as a secret given as an argument |

Every rule has an `id`, printed with each finding.

## License

MIT.

Made by KG ProDesign, who run [SitePage](https://sitepage.app).
