# Persistent milestone and task engine for AI agents (moirai)

**Copy this if:** You need project goals that outlive a chat session, with dependencies between tasks and explicit approval before agents create commitments.

**Keywords:** milestones, task dependencies, project goals, agent planning, todo engine, typescript

Durable milestone + task dependency engine from the original project: milestones with
sub-tasks, `blockedBy` dependencies, three execution modes
(auto/prompt/suggest), blueprint components/relationships, drift detection
(Sentinel), attention nudges (Lantern), and project scaffolding
(Genesis/agentsMd). The engine is pure and UI-free; the host app wired
execution modes to its own runtime, which is **not** included.

## Steal it if

You want a dependency-aware milestone tree that outlives a single chat
session — the thing session todo-lists in coding agents don't give you.

## What's here

- `moirai.ts` — milestone/task engine (imports only `./types`)
- `sentinel.ts`, `lantern.ts`, `blueprint.ts` — drift detection, attention, blueprint parsing
- `genesis.ts`, `agentsMd.ts`, `intel.ts`, `stack.ts` — project scaffolding / stack facts
- `types.ts` — shared types (trim to what you use)
- `*.test.ts` — colocated tests per module

## Verify

```bash
npx vitest run moirai   # from the repo root of this shelf (vitest is a devDependency there)
```

Dec 2026 snapshot (Dec 2026), unmaintained snapshot. MIT — see `../LICENSE`.
