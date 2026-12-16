# Moirai mechanics

## Module map

| File | Responsibility |
|---|---|
| `types.ts` | Shared types: `Milestone`, `Task`, modes/statuses, blueprint graph types, genesis/intel types |
| `moirai.ts` | Engine: create/toggle/start/complete tasks, progress, overdue, `canStart` gating |
| `sentinel.ts` | Drift detection: compares blueprint/plan against project reality |
| `lantern.ts` | Attention/nudge events (blocked or stale work surfacing) |
| `blueprint.ts` | Markdown blueprint → component/relationship graph → Markdown round-trip |
| `intel.ts` / `stack.ts` | Project facts (stack detection) feeding genesis/agentsMd |
| `genesis.ts` / `agentsMd.ts` | Scaffold generators (project docs, AGENTS.md content) |

## Public surface (main exports)

- Identity: `newMilestoneId()`, `newTaskId()`
- Lifecycle: `createMilestone`, `createTask`, `applyTaskToggle`,
  `startTask`, `completeTask`, `applyComplete`, `applyMode`
- Queries: `progressOf(m)`, `canStart(m, all)`, `isOverdue(m, now)`
- Sentinel/Lantern/Blueprint/Genesis: see each module's exports and tests

All engine functions are pure transitions: `(milestone, …) → milestone`.
No function mutates its input or touches IO — copy that discipline and
the host wiring stays easy.

## Invariants & failure behaviour

- A task cannot start until its milestone's `blockedBy` set is satisfied
  (`canStart` is the single gate; hosts must call it, the engine can't
  enforce it after the fact).
- Completion is explicit (`completeTask`/`applyComplete` with
  timestamps); there is no implicit done-by-absence.
- Blueprint parsing is tolerant text-in/graph-out; malformed lines are
  skipped, not fatal (see `blueprint.test.ts` cases).

## Host seams (what you must supply)

Persistence (the original project used SQLite; `.miton/milestones.json` in earlier
iterations), execution-mode reactions (spawn-on-ready daemon),
promotion UI (accept flow), and any rendering. None of that is here.

## Tests

Colocated `*.test.ts` per module; run from the shelf root:
`vitest run moirai`. Extraction changes: files copied verbatim from
`packages/codex/src/` (plus `intel.ts`/`stack.ts`, initially missed,
restored when tests exposed them); example absolute paths in tests
scrubbed to `/Users/example/...`.
