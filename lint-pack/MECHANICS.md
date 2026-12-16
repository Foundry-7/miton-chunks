# Lint pack mechanics

## Module map

| File | Rule enforced |
|---|---|
| `lint-design-tokens.mjs` | Canonical design-token scale only (`surface/accent/text-…` family) |
| `lint-raw-palette.mjs` | Raw colour-palette classes fail |
| `lint-model-display.mjs` | Display-name resolution enforced on covered surfaces |
| `lint-canonical-ui.mjs` | Canonical UI component requirements per surface |
| `lint-adr-closeout.mjs` | ADR close-out contract (production caller per artifact) |
| `lint-docs-spelling.mjs` + `lib/docs-markdown.mjs` + `docs-policy.json` | Documentation spelling/format policy scope |

All are plain Node ESM scripts (`node --check` clean at extraction);
`lint-docs-spelling` additionally uses the vendored docs-markdown
helper copied into `lib/`.

## Invariants & failure behaviour

- Findings print file:line and exit non-zero; clean scopes exit 0.
- Scopes are explicit path lists — a file not in scope is never
  scanned, which is both the feature (fast, predictable) and the
  trap (forgetting to add a new surface leaves it unguarded).

## Host seams — the adaptation work

Replace, per lint: scope globs, token/package name constants, and
policy JSON. The canonical-UI lint additionally parses its own
requirements table from its source — keep that structure or rewrite
the test-facing shape accordingly.

## Tests & extraction notes

Upstream tests omitted deliberately (they assert the original project's tree:
`apps/desktop/src/components/...` layouts, fleet/display fixtures).
Each script was syntax-checked at extraction; write your own scope
fixtures when adopting. Files copied from the original project's `scripts/` plus
`scripts/lib/docs-markdown.mjs` and `scripts/docs-policy.json`.
