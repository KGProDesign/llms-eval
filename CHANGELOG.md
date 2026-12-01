# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-11-30

### Added

- `llms-eval score`: scores an AI transcript against a `commands.json` allowlist and prints
  `invented: N, violations: M`, whether the transcript read your docs, and one line per finding.
- Transcript readers for JSON Lines session logs (Claude Code, Codex CLI) and plain-text or Markdown exports.
- Rules as data: `match` with `unlessUserAsked` and `runOnly`, `flag`, `regex` and `command` with `maxPositionals`.
- `--docs` mode for scoring documentation pages, and `--json` output.
- `llms-eval commands --from-help`: builds the allowlist from a commander-style `--help`, with `--check` for drift.
