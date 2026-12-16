# Skills + Muses design

## Problem

Coding agents accumulate skills (prompt packs, procedures) faster than
any one host can govern them: which skills exist, which are allowed to
run autonomously, what a self-proposed new skill must pass before it
registers. the original project needed a registry with invocation policy, plus a
prompt library whose outputs are structured, not vibes.

## Decisions

- **Registry is the policy point.** `skills/` centralises skill
  definitions, sources, and routing signals
  (`CommandDefinition`, `RegistryEntrySource`, `ExecutionMode` in
  `shared-types.ts`); hosts query the registry instead of scanning
  folders ad hoc. The barrel stays browser-safe — Node-only pieces
  (self-evolution store) live behind explicit subpaths.
- **Self-evolution is gated, never silent.** The selfEvolve pipeline
  proposes new skills from sessions, but proposals pass a two-axis
  confidence check (Aegis safety scan must be clean *and* quality
  thresholds), daily auto-register caps, and name-collision handling
  that produces reviewable drafts instead of overwriting. Raw safety
  findings never enter drafts — only summaries.
- **Muses: prompts as structured inference.** `muses/` treats prompt
  selection/inference as a typed library problem (zod schemas at the
  boundary), so prompt variants are validated data, not string
  concatenation scattered through call sites.

## Alternatives rejected

- *Folder-scan-only skill loading* — no policy point; anything on disk runs.
- *Auto-registering learned skills* — the cap/draft machinery exists
  precisely because learned skills are untrusted until reviewed.

## Dated assumptions

Dec 2026, `SKILL.md`-era formats. Aegis helpers vendored under
`skills/aegis/` are the original project's safety scanners (PII redaction, injection
detection, multimodal scan) — functional, but tune detection to your
own policy. Provenance: `provenance/` (muses.md, ADR-0215/0278/0285).
