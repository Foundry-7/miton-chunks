# Lint pack design

## Problem

Conventions documented in prose decay. the original project's rules that mattered —
design tokens only from the canonical scale, no raw palette classes,
user-visible text shows display names not routing ids, ADRs don't
close without production-caller evidence — needed to fail builds, not
rely on reviewer vigilance.

## Decisions

- **Greppable rules, executable enforcement.** Each lint encodes one
  rule as a deterministic scan over an explicit file scope, exiting
  non-zero with the offending locations. The design-token lints are
  the archetype: paint only via canonical token names so usage is
  grep-able and drift is mechanically detectable.
- **Scope is declared, not discovered.** File globs/scopes live at the
  top of each lint (and in `docs-policy.json` for the spelling lint),
  so adding a surface to a rule is a deliberate one-line change.
- **Tests assert the author's tree — by design, upstream.** The
  originals' test suites verified the lints against the original project's real
  layout (including the canonical-UI requirements parsed out of the
  lint source itself). Those tests are the original project-specific and are not
  included here; see MECHANICS.md.

## Alternatives rejected

- *Style guides + code review* — the decay this pack exists to prevent.
- *One mega-linter* — per-rule files let teams adopt one guardrail
  at a time and delete failures locally during bring-up.

## Dated assumptions

Dec 2026. Token names, package names (`@miton/*`), and directory
layout (`apps/desktop/src/...`) are the author's — the constants at
the top of each file are the adaptation surface.
