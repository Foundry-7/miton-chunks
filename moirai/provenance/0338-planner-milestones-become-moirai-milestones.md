# ADR-0338: Planner milestones become durable Moirai milestones

**Status:** Accepted **Date:** 2026-11-13 **Deciders:** James (Foundry Seven), implementer
**Scope:** Planner contract + Moirai durability (desktop plan loop)

## Context

Two milestone systems grew side by side without speaking. The planner contract (`milestones[]` with
stack, connects, outOfScope and rejected) exists only for one plan's review, while Moirai — the
invariant's cross-surface per-project goals & todos primitive (ADR-0146) — lives in
`.miton/milestones.json` and surfaces in Goals, Progress and Docs. The planner never read Moirai,
and plan milestones never became Moirai entries. At Accept, `promotePlanSteps` filed every step as
an ad-hoc task under the To-dos bucket, so a game engine's subsystems surfaced as one flat todo list
instead of split across its goals. Milestones felt unused because, durably, they were.

## Decision

Planner milestones **are** Moirai milestones:

1. **Planner creates, Moirai shows.** Each `milestones[]` entry becomes a durable Moirai milestone
   at step promotion, and each plan step names its milestone (`step.milestone` →
   `step.milestoneName`). The step's durable task is created under that goal; steps without a
   milestone keep the legacy To-dos bucket.
2. **Normalised-name resolution.** Names resolve by `normaliseMilestoneName` (lowercase, punctuation
   folded), so "Street engine" and "street-Engine" reuse one goal across plans. The host enforces
   the reference at registration: a step milestone that matches no contract milestone is a private
   repair bounce, not an orphan task.
3. **Granularity is instruction, tests are not.** Complex domains get 10–30 milestone steps where
   the project needs them. No count gate enforces this; the budget rule stays "at least 5 minutes
   per planned step" everywhere (shared contract, tool schema, prompt, reviewer).
4. **Read-first is file-based.** The planner is told to check `.miton/milestones.json` and reuse
   existing names. Live prompt injection of the milestone list is deferred (see below) because the
   Rust kernel composes its prompt from the static manifest; the host reuse in (2) makes correctness
   independent of the model having seen the list.

## Consequences

- New projects file their goals at Accept, not at first manual creation. Goals, todos, workflow runs
  and documents remain attributes of the active project via `moiraiStore`.
- Renaming a milestone in Goals does not rename future plans' contract names; normalisation is the
  bridge, and synonyms still fork goals.
- Fences that predate this ADR carry no `- Milestone:` lines and promote exactly as before.

## Close-out contract

- Live artifact: `packages/shared/src/plan-run.ts`#`normaliseMilestoneName` — production caller:
  `apps/desktop/src/lib/planStepPromotion.ts`#`promotePlanSteps`.
- Live artifact: `apps/desktop/src/stores/projectFileStore.ts`#`moirai_ensureMilestone` — production
  caller: `planStepPromotion.ts`#`promotePlanSteps` (contract milestones and legacy on-demand
  ensure).
- Live artifact: `apps/desktop/src/stores/projectFileStore.ts`#`moirai_createTaskInMilestone` —
  production caller: `planStepPromotion.ts`#`promotePlanSteps`.
- Live artifact: `apps/desktop/src/lib/tempestBridge/hostPlanTool.ts`#`buildPlanFence` — emits
  `- Milestone:` sub-bullets and rejects unknown milestone names; recovered by
  `components/chat/parsePlan.ts`#`parsePlan` and compiled by `lib/planRunLifecycle.ts`#`compilePlan`
  into `PlanDefinition.milestones` / `PlanStepDefinition.milestoneName`.

## Partial scope (open items and their destination)

- **Live Moirai read-first in the prompt** (milestone titles injected as a dynamic prompt layer).
  Destination: a follow-up prompt-layers change that keeps kernel/manifest parity; host-side
  normalised reuse is the correctness mechanism until then.
- **Synonym dedupe** ("Physics" vs "Movement" for the same goal) needs embedding or model-assisted
  matching. Destination: Backlog; today those fork into two goals honestly rather than merging on a
  guess.

## Verification

- TypeScript: `normaliseMilestoneName` + per-step milestone round-trip (shared draft → fence →
  parser → durable definition), unknown-name rejection at the plan tool, milestone-aware promotion
  (tasks under ensured goals, fallback to To-dos), and `ensureMilestone` / `createTaskInMilestone`
  dedupe in the store.
- Both surfaces run under `pnpm lint`, `pnpm typecheck`, `cargo clippy --all-targets -- -D warnings`
  and `cargo test`. This change is renderer + shared model; no network-egress behaviour is altered,
  so the ADR dual-surface egress rule is not engaged.

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
