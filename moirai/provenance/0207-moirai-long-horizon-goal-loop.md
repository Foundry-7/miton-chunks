# ADR 0207: Moirai-Backed Long-Horizon Goal Loop

**Status:** Accepted **Date:** 2026-07-19 **Deciders:** James (Foundry Seven), Architect
**Related:** [ADR-0025](0025-long-horizon-goal-mode.md) (historical Goal Mode design — superseded
for storage; loop survivors relocate here), [ADR-0146](0146-cross-surface-project-goals.md) (Moirai
= cross-surface goals SoT), [ADR-0028](0028-right-side-progress-panel.md) (superseded Progress Panel
— Progress Rail / Goals replace it), [ADR-0030](0030-execution-modes.md) (reserved `Agent` mode /
mode-freeze), [ADR-0033](0033-high-stakes-classifier.md) (subagent verifier routing),
[ADR-0021](0021-stall-detection.md), [ADR-0070](0070-hosted-database-service.md),
[ADR-0194](0194-signature-ui-design-authority.md) (standing gate 4),
[ADR-0217](0217-project-awareness-gap-closeout.md) (project-awareness orphans — Step 42; does
**not** own Goal Loop), `docs/development_trail.md` Step **20a**,
`docs/plans/miton-signature-ui-programme.md` Phases 10–13

---

## Context

ADR-0025 designed a walk-away Goal Mode: set a high-level objective, run an outer verify-and-iterate
loop, surface progress outside chat. ADR-0146 (2026-07-03 / 2026-07-12) correctly killed the
per-session `goalStore` and made `moiraiStore` the cross-surface goals primitive. The 2026-07-12
supersession of ADR-0025 left ownership of the **outer loop** broken — ADR-0146 still said
“Plan-mode outer loop remains in 0025,” but 0025 is Superseded and must not be implemented against.

Miton therefore has Moirai goals, Progress Rail, milestone `auto` subagent spawns, YOLO, and Full
access — but **no** machine-checked verify-and-iterate loop that lets a user set a goal, leave the
app open, and return to a verified finished result. That loop is still product intent. This ADR
rescues the surviving loop design from ADR-0025, rebinds it to Moirai, and owns Step 20a of the
development trail.

---

## Decision

Ship a **Moirai-backed long-horizon Goal Loop** as an additive Tempest outer loop. Persistence and
progress UI bind to Moirai / Progress Rail / Goals — never a resurrected `goalStore`.

### Source of truth

- **Project goals / milestones / tasks** live in `moiraiStore` (ADR-0146). No `goalStore.ts`, no
  `<workspace>/.miton/goals/<id>.json`, no `Goal` discriminated-union type from ADR-0025.
- A session holds an **active-goal pointer** (session-scoped): `{ projectId, milestoneId, taskId? }`
  into Moirai. Starting `/goal` creates or selects a Moirai milestone (and optional task) and sets
  the pointer.
- Loop status fields that ADR-0025 put on `Goal` (`iterations`, `tokensUsed`, `lastVerify`,
  `executionModeAtStart`, caps) live on the session pointer / chronicle session extra, not a
  parallel goals registry.

### Outer loop

- `packages/tempest/src/goal-loop.ts` — `runGoalLoop` wraps the existing inner `runLoop`.
- `packages/tempest/src/goal-parser.ts` — strict `GOAL_VERIFIED` block parser (unit-tested;
  adversarial / malformed → `met: false`).
- Verifier union (unchanged contract from ADR-0025 survivors): `block` | `command` | `subagent` |
  `none` (explicit `--no-verify` only; never a silent default).
- Default verifier selection follows Pathfinder task category + high-stakes auto-route to `subagent`
  (ADR-0033) when that ADR is Accepted; until then, code/test defaults to `command`,
  research/writing to `block`.
- Caps: iteration cap (default 20, hard max 100), time cap (default 15 minutes), Treasury / stall /
  Aegis / Styx composition — the loop runs **inside** existing safety systems, not beside them.
- Events: prefer `moirai` event family with the same payloads ADR-0025 named `goal://started` /
  `goal://iteration` / `goal://status` (ADR-0146 already redirected those names).

### `/goal` and execution mode

- `/goal` becomes a real loop entry (not a prompt-injection shim in `packages/skills`).
- While a goal loop is active, freeze the session execution mode at start (`executionModeAtStart`).
  If ADR-0030’s reserved `Agent` (Long-Horizon) mode is shipped, prefer it for new goal runs;
  otherwise freeze the user’s current mode for the loop duration.

### Progress UI

- Progress Rail + Goals surfaces (ADR-0146 / Step 6) are the status surfaces — **not** the ADR-0028
  five-widget Progress Panel.
- Local-only: the desktop app must be running. No cloud agents
  (`docs/positioning/cloud-agents-disavowed.md`).

### Signature UI alignment (hard gate)

- Desktop chrome for the loop (Mode chip freeze affordance, Progress Rail / Goals status, any new
  banners) composes under ADR-0194 standing gate 4 (Phase 0.4 + platform profile).
- **UI-bearing implementation and Step 20a close-out** must not claim ✅ CLOSED until Signature UI
  **Gates 10–13** are green (`docs/plans/miton-signature-ui-programme.md` Phases 10–13).
- Pure Tempest package slices (`goal-loop.ts`, `goal-parser.ts`) may land before those gates; any
  desktop surface that ships with them must wait for or immediately re-verify against Gates 10–13.

### Trail ownership

- Development trail **Step 20a** owns implementation sequencing.
- Tracker Phase 7.6 loop checkboxes redirect here; do not implement against ADR-0025.
- **Anti-duplication:** Project Home, steering markdown write-back, continuous wiki policy, Genesis
  remnant / `MITON.md` scaffold, and Sentinel enrichment **feed** are owned by
  [ADR-0217](0217-project-awareness-gap-closeout.md) / Step **42** — not this ADR.

---

## Consequences

### Positive

- Restores a single greppable owner for walk-away Goal Mode after ADR-0025’s supersession.
- Keeps one goals primitive (Moirai) — no parallel store drift.
- Machine-checked verify contract survives (block / command / subagent).
- Explicit Sig UI Gates 10–13 dependency prevents UI close-out ahead of the parallel programme.

### Negative

- Goal Loop remains unbuilt until Step 20a executes; users still lack true walk-away autonomy today.
- UI close-out is gated on Signature UI Phases 10–13 completing in parallel.
- ADR-0030 `Agent` mode may still be Proposed when the loop ships — freeze-current-mode is the
  fallback.

### Neutral

- Milestone `auto` subagent spawns (`useMoiraiAutoExecute`) remain a narrower adjacent feature; the
  Goal Loop is the session-level verify contract, not a replacement for per-milestone auto.

---

## Alternatives considered

1. **Implement against ADR-0025 as-written** — Rejected: Superseded; resurrects `goalStore`.
2. **Fold the full loop into ADR-0146** — Rejected: ADR-0146 is the storage/promotion ADR; mixing a
   large Tempest loop design would bloat it and hide ownership.
3. **Ship YOLO + Full access + Moirai `auto` as “good enough”** — Rejected: no verify contract, no
   iteration caps, no walk-away completion guarantee.
4. **Cloud / background agents** — Rejected: positioning forbids cloud agents; local desktop session
   is the runtime.

---

## Compliance

- No `any`; AU English; no placeholders; no secrets; wiring rule applies when Step 20a lands code.
- ADR close-out contract: every differentiating artifact needs a non-test production caller before
  Step 20a is marked closed.
- Dual-surface verification N/A for the loop itself unless network enrichment is added later.

---

## Verification

- Unit tests: `goal-parser.ts` (valid / malformed / empty evidence / tool-call position ignore).
- Unit / integration tests: `goal-loop.ts` (satisfy, exhaust iteration, exhaust time, command
  verifier, pause/abandon).
- Desktop: `/goal` starts loop, Progress Rail reflects iteration / satisfied / exhausted; mode
  freeze visible.
- Close-out blocked until Signature UI Gates 10–13 green for UI surfaces.
- `pnpm lint && pnpm typecheck && cargo clippy --all-targets -- -D warnings && cargo test` green.

---

## Trail & tracker

- `docs/development_trail.md` — Step **20a**
- `docs/implementation_tracker.md` — Phase 7.6 loop rows → this ADR
- Signature UI programme — Phases 10–13 / Gates 10–13 hard dependency for UI close-out

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
