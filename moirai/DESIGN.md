# Moirai design

## Problem

Coding agents keep todo lists inside a single session. The list dies
with the session, can't be shared with other surfaces (editor, docs,
CLI), and — worse — agents silently create commitments the user never
agreed to. the original project needed project goals that are **durable, cross-surface,
and consent-gated**.

## Decisions

- **Engine pure, host wired.** The engine modules (`moirai.ts`,
  `sentinel.ts`, `lantern.ts`, `blueprint.ts`) do no IO and import
  nothing outside `./types`. Persistence, daemon spawning, and UI lived
  in the host app (SQLite store, `moiraiStore`) and are *not* included
  here. This split was deliberate (see `provenance/codex.md`): "the
  store wires `applyMode` to daemon spawning, but the engine itself is
  pure."
- **Explicit-consent promotion (ADR-0338).** A planner creates draft
  milestones; nothing becomes a durable Moirai milestone until the
  user accepts. Agents cannot silently create commitments. Session
  todo tools were rewired to route creations through this promotion
  path rather than writing goals directly.
- **Three execution modes per milestone** — `auto` (spawn when
  `blockedBy` is satisfied), `prompt` (ask first), `suggest` (surface
  only). Mode is data on the milestone, applied by the host.
- **Blueprints are plain text in, graph out.** Project blueprints are
  Markdown with a `- [kind] name` component grammar, parsed into a
  component/relationship graph (`blueprint.ts`) that Sentinel drift
  checks against the real tree.

## Alternatives rejected

- *Session todo lists as the system of record* — ephemeral, invisible
  to other surfaces.
- *GitHub/Linear issues as the milestone store* — external dependency
  for what is fundamentally local project state (a Linear sync existed
  in the original project, ADR-0314, as a projection, not the source of truth).

## Dated assumptions

Extracted Dec 2026 (Dec 2026 snapshot). Types in `types.ts` include
the original project-flavoured fields (modes, reconcile status) — trim freely.
Full rationale: `provenance/` (ADR-0009, 0146, 0207, 0314, 0338;
`codex.md`).
