# ADR 0009: Codex Project Intelligence — Engines, Stores, Pane, and Persistence

**Status:** Accepted **Date:** 2026-06-14 **Deciders:** James (Foundry Seven) **Related:**
`docs/plans/MITON_MASTER_PLAN.md` §13 (Codex), `docs/plans/MITON_PLAN_VOL2.md` §30.10 (Lantern),
`docs/system_architecture.md` (Codex row), `docs/architecture/codex.md` (full spec),
`docs/implementation_tracker.md` (Phase 5)

---

## Context

Phase 4 closed with Arts & Subagents wired into Tempest. The next layer of value is **project
intelligence** — Miton understanding the whole project, not just the current message. The master
plan §13 defines Codex, Moirai, and Sentinel; Vol II §30.10 defines Lantern.

The implementation tracker listed placeholder stubs and a single set of store files
(`moiraiStore.ts`, `sentinelStore.ts`) with the right names but minimal logic. No engine modules
exist yet. No sidebar pane renders for `pane === "codex"`. No git data flows into Sentinel.

We must decide:

1. **Engine layout** — single file per engine, or one mega-file?
2. **Where types live** — `packages/shared` (single source of truth) or `packages/codex` (engine
   owns its domain types)?
3. **Storage** — per-project (`.miton/`) or global (`~/.config/miton/codex/`), matching the
   Gnosis/Chronicle split?
4. **Git source** — call `run_command` (already exists) or add typed `commands/git.rs`?
5. **Moirai auto-execute** — how does a milestone actually start a daemon?
6. **Lantern scope** — full Vol II §30.10 (conversation + scan + readme) or narrow cut?

---

## Decisions

### 1. One engine module per subsystem

Each of Codex, Moirai, Sentinel, Lantern gets its own `src/<name>.ts` inside `packages/codex/`. Pure
functions, no React, no Tauri, no Zustand. The umbrella `@miton/codex` re-exports from
`src/index.ts`. This matches how `@miton/subagent` splits `registry.ts` from `executor.ts` and how
`@miton/skills` keeps each art in its own file.

Rationale: keeps file size small, makes per-subsystem testing trivial, and lets us defer wiring
(Moirai → daemon spawning) to a single file later.

### 2. Types in `packages/codex`, re-exported from `packages/shared`

`packages/codex/src/types.ts` is the source of truth for `ProjectBlueprint`, `Milestone`,
`DriftAlert`, `LanternSignal`, `DriftKind`, `LanternKind`, `MilestoneMode`, `SentinelScanInput`,
`LanternScanInput`, `GitStatusSummary`, `GitDiffSummary`. `packages/shared/index.ts` re-exports them
so app-level code keeps importing from `@miton/shared`.

Rationale: matches how `@miton/subagent` owns `SubagentRun` and how `@miton/skills` owns `Art` —
each package owns its domain. The shared barrel just widens the import surface for the desktop app,
which is the existing convention for all data shapes that flow into the UI.

### 3. Per-project storage under `.miton/`

`.miton/blueprint.md` (markdown, human-editable, can be committed) and
`.miton/{milestones,drift,lantern}.json` (structured state, conventionally gitignored). This mirrors
how Gnosis already reads `.miton/rules/` and `MITON.md` from the project root.

Chronicle (sessions) stays global under `~/.config/miton/chronicles/` because sessions are
inherently cross-project. Codex is inherently project-scoped.

Rationale: makes the blueprint a first-class project artifact. The user can edit `blueprint.md` in
any editor, commit it to a PR, and the next agent session picks up the change automatically.

### 4. Typed `commands/git.rs`

Two new Tauri commands: `git_status(project_root)` and `git_diff(project_root, max_patch_lines)`.
Both return typed `GitStatusSummary` / `GitDiffSummary` structs derived with `Serialize`.

Rationale: `run_command` works but is stringly-typed, has no error contract, and forces every
consumer to re-parse porcelain output. Sentinel is the second consumer after Beacon; a third
(`codex drift history`) is coming in Phase 6. Centralising the parse + adding a 5-second timeout is
worth the ~80 lines of Rust.

### 5. Moirai auto-execute: `moiraiStore` triggers `spawnSubagent`

When `mode === "auto"` and a milestone transitions to "ready" (all `blockedBy` completed), the store
calls `spawnSubagent` from `@miton/subagent` with a synthesised prompt built from the milestone
title, description, and first three tasks. The daemon's id is written to the task's `subagentRunId`.

The `prompt` and `suggest` modes don't spawn — they emit a `Signal` to the suggestion strip. The
store stays mode-aware but the daemon dependency lives in the store layer, not the engine (the
engine stays pure).

Rationale: keeps `packages/codex` dependency-free (it currently has no dependencies per
`system_architecture.md` line 86). The desktop app is the integration point for daemon spawning,
which already has the right imports.

### 6. Full Vol II §30.10 Lantern scope

Three signal sources, all running in `scanLantern`:

- **Conversation** — when the active chronicle has ≥ 10 messages, analyse the last 20 user/assistant
  turns. Heuristic-based (no LLM call).
- **Scan** — turn `DriftAlert`s of kind `stale-doc` / `untested` into `doc-stale` / `test-gap`
  signals.
- **Readme** — `scoreReadme` computes doc coverage across the project.

Rationale: Vol II §30.10 is the source of truth. A narrow cut would defer work to a later phase and
create a half-built subsystem. The heuristics are string-based and small — a few hundred lines of
code, fully testable.

---

## Consequences

### Positive

- The Codex sidebar pane becomes useful: one tab for "what is this project", one for "where are we",
  one for "is it healthy", one for "what's the agent learning".
- Blueprint is shareable, version-controllable, and human-editable.
- Drift detection catches blueprint↔code drift in PRs.
- Moirai is the only subsystem that can autonomously schedule work, which closes the loop on
  "agentic IDE" — the agent plans, executes, and reports.

### Negative / Risks

- **Per-project storage means multi-instance races** — if two Miton windows open the same project,
  both write to `.miton/milestones.json`. Mitigation: the write is a full-file replace, and
  zustand's persistence is debounced via `setTimeout(0)`. A Phase 6 enhancement could use a
  `LockFile` or broadcast channel. Acceptable for now: Miton is single-user-per-project in Phase 5.
- **Lantern heuristics are noisy** — string-matching for "this doesn't work" will produce false
  positives. Mitigation: signals are dismissable, and dismissed signals are persisted in
  `lantern.json` so they don't recur.
- **Moirai auto-execute can spawn many subagents at once** if a milestone has many parallel-ready
  tasks. Mitigation: tasks inside a milestone run sequentially within a single daemon session, not
  as parallel subagents.

### Neutral

- Total scope: ~1500 lines of TypeScript, ~120 lines of Rust, one new sidebar pane, four new store
  files, and a new Tauri command module. Co-located tests throughout.
- `packages/codex/package.json` gains `vitest` (already present) and no runtime dependencies. It is
  still pure-TS.

---

## Alternatives Considered

### A. Put everything in `apps/desktop/src/lib/codex.ts`

Pros: zero new package work. Cons: violates the "engine in packages, app glue in app" pattern. Codex
logic would be harder to test in isolation and would leak into the bundle even when not needed.

### B. Use `run_command` instead of typed `commands/git.rs`

Pros: zero Rust work. Cons: Sentinel and Beacon both end up parsing porcelain output. No typed
contract. No timeout. We accept this for one-off shell use but the recurring read path deserves a
typed command.

### C. Store Codex state globally like Chronicle

Pros: simpler persistence. Cons: blueprint loses its "project artifact" character. A user with three
Miton projects ends up with three unrelated blueprints, none of which can be committed to a repo.

### D. Skip Lantern for Phase 5

Pros: smaller surface, faster to land. Cons: the doc-freshness signal is the single most actionable
thing Codex produces. Deferring it means Phase 5 ships without the most user-visible feature.

> **Disposition (2026-08-08, Deferred Task Audit Bucket D01):** dismissed — rejected at decision
> time; Lantern shipped in Phase 5. No further action.

### E. Moirai tasks as parallel subagents

Pros: faster wall-clock. Cons: 12 parallel LLMs blow the budget and produce conflicting file edits.
Sequential execution inside a single daemon session is correct.

---

## Implementation Plan

1. **Engines** — `packages/codex/src/{blueprint,moirai,sentinel,lantern,types}.ts`
2. **Stores** — extend `moiraiStore.ts` and `sentinelStore.ts`, create `codexStore.ts` and
   `lanternStore.ts`
3. **Tauri** — `commands/git.rs` + `git_status`, `git_diff` handlers + tests
4. **UI** — `apps/desktop/src/components/codex/CodexPane.tsx` + four sub-tab components
5. **Integration** — wire CodexPane into `App.tsx`, register signal sources, add StatusBar chips
6. **Verification** — `pnpm lint && pnpm typecheck && pnpm test`, `cargo clippy && cargo test`

All steps run in sequence; no dependency on any future phase.

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
