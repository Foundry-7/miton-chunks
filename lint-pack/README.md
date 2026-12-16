# Greppable guardrail lints for AI-assisted repos (design tokens, model display, ADR close-out)

**Copy this if:** Your conventions keep decaying in prose and you want them to fail builds instead.

**Keywords:** lint rules, design tokens, adr, documentation lint, ci checks, nodejs

Six small Node lints from the original project's `scripts/` that encode repository
policy as executable checks:

- `lint-design-tokens.mjs` — design-token usage must stay on the
  canonical greppable scale; raw palette classes fail.
- `lint-raw-palette.mjs` — companion raw-palette guard.
- `lint-model-display.mjs` — user-visible surfaces must render resolved
  model display names, never raw model ids.
- `lint-canonical-ui.mjs` — canonical UI component usage requirements.
- `lint-adr-closeout.mjs` — ADR close-out contract checks (production
  caller evidence per differentiating artifact).
- `lint-docs-spelling.mjs` (+ `lib/docs-markdown.mjs`, `docs-policy.json`)
  — documentation spelling/format policy scope.

## Honest limits

These lints encode **the author's repository layout** (paths such as
`apps/desktop/src/...`, token names, doc policy). They are included as
worked patterns to adapt — copy the structure, replace the path/token
constants at the top of each file. Their upstream tests asserted the
author's tree and are therefore **not included**; every script here is
syntax-checked (`node --check`) at extraction time.

Dec 2026 snapshot, unmaintained.
MIT — see `../LICENSE`.
