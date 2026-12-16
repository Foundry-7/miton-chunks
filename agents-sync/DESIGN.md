# agents-sync design

## Problem

Running several coding-agent harnesses (Claude Code, Codex,
Antigravity, OpenCode) means the same skills and permission rules must
exist in four different file layouts and formats. Hand-mirroring them
guarantees drift — the worst failure is silent: one harness quietly
loses a skill or a deny rule.

## Decisions

- **One source, generated outputs, never hand-edited.** `agents/skills/**`
  is the source; `.claude/skills`, `.agents/skills`,
  `.claude/settings.json`, `.codex/config.toml`,
  `.agents/agy-settings.json`, and `opencode.json` are build artifacts
  with a "do not edit" header. Change the source, re-run.
- **`--check` is the CI contract.** Missing, stale, *or extra* outputs
  fail the check — extras matter because a deleted skill leaving a
  stale mirror behind is exactly the silent-drift failure above.
  Write mode therefore *deletes* extras (see `write()`/`extras()`).
- **Byte-for-byte skill mirroring.** Skills are copied verbatim into
  each harness's skills folder rather than transformed per harness;
  the SKILL.md format is shared enough across harnesses that
  transformation would be risk without benefit.
- **Policy is code, marked as example.** The `agy` permission deny
  list (secrets, git push, hook-skipping, publishing, network clients,
  `gh` writes) encodes one team's unattended-run policy. In this
  extraction those entries are labelled `EXAMPLE` — they are a
  starting policy to adapt, not universal defaults.

## Alternatives rejected

- *Symlinks/dotfiles sync* — Windows and harness-specific paths make
  this fragile; generated files travel through ordinary git.
- *Per-harness transforms* — complexity spent where the formats agree.

## Dated assumptions

Harness output layouts as of Dec 2026 (Claude settings schema, Codex
TOML, agy `--settings` JSON, OpenCode `opencode.json`). Re-verify
against current harness docs before relying on generated files.

## Extraction changes (Dec 2026)

`ROOT`/`isMain` were imported from the original project's `scripts/agent/env.mjs`;
they are now local (root = parent of this folder, overridable via
`AGENTS_SYNC_ROOT`). Header/policy comments generalised; behaviour
and output bytes unchanged (fixture-verified).
