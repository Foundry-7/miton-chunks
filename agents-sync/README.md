# Sync agent skills and config across Claude Code, Codex, OpenCode and agy (agents-sync)

**Copy this if:** You run more than one coding-agent harness and are tired of mirroring skills and settings by hand.

**Keywords:** claude code skills, codex config, opencode, agents.md, harness config sync, llm agents

Generates `.claude/skills`, `.agents/skills`, `.claude/settings.json`,
`.codex/config.toml`, `.agents/agy-settings.json`, and `opencode.json`
from a single `agents/` source tree, so Claude Code, Codex, Antigravity
(`agy`), and OpenCode all read the same skills/rules instead of four
hand-maintained copies.

## Steal it if

You run more than one coding-agent harness and are tired of mirroring
skills/settings between them by hand.

## Use

```bash
node agents-sync.mjs           # write generated files (deletes extras)
node agents-sync.mjs --check   # fail if missing/stale/extra (use in CI)
AGENTS_SYNC_ROOT=/path/to/repo node agents-sync.mjs
```

Repo root defaults to the parent of this chunk's folder; override with
`AGENTS_SYNC_ROOT`. The permission policy blocks in the source are the
original author's example settings (marked `EXAMPLE`) — adapt them to
your repo, especially the `agy` deny list and any release-command names,
before running unattended agents with them.

Verified Dec 2026 on a fixture tree (write, then `--check` passes;
generated files match). Extracted from the original project's `scripts/agents-sync.mjs`;
the surrounding workflow is documented in `../docs-playbook/`.
Unmaintained snapshot. MIT — see `../LICENSE`.
