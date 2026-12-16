# ADR 0146: Cross-Surface Project Goals & Todos (Moirai Promotion)

**Status:** Accepted **Date:** 2026-07-03 **Deciders:** James (Foundry Seven), Architect
**Related:** [ADR-0025](0025-long-horizon-goal-mode.md) (Phase 7.6 storage — folds into this ADR),
[ADR-0207](0207-moirai-long-horizon-goal-loop.md) (Moirai-backed outer Goal Loop — Step 20a),
[ADR-0028](0028-right-side-progress-panel.md) (Phase 7.7 — folds into this ADR),
[ADR-0083](0083-editor-polish-agent-transparency.md) (Phase 14.2 chat-first cluster),
[ADR-0129](0129-project-state-share.md) (Phase 14.11 — share payload gets Moirai + workflow runs),
[ADR-0145](0145-beginner-chat-first-flow.md) (chat-first beginner flow — Project becomes the
project-scoped goals container)

---

## Context

Miton already has the wheel for project goals — the **Moirai** engine and `moiraiStore`
(`apps/desktop/src/stores/moiraiStore.ts`, persistence in `<projectRoot>/.miton/milestones.json`).
The CodexPane's Milestones tab renders the tree; `PreFlightCard` shows it during Plan-mode chat; the
Sidebar shows live sub-task rows when expanded. The pure engine lives in
`packages/codex/src/moirai.ts`. Three execution modes (`auto`, `prompt`, `suggest`) are supported.
Status reconciliation (`progressOf`, `applyTaskToggle`, `applyComplete`, etc.) is pure and
unit-tested.

The wheel is **Developer-surface only**. A writer in the Document surface who has a Moirai-tracked
project never sees the milestone tree. A maker shipping an app with a roadmap never sees a goal
list. A power user building a workflow never sees project progress. The chat `todoTool` (currently a
string-returning shell in `packages/tools/src/builtins.ts:74–114`) was supposed to flow into
`useTaskListStore` (which is in-memory only and never reads back — `TaskListCard` is dead code).

`loomStore.Project` is a folder-registry concept with five fields
(`apps/desktop/src/stores/loomStore.ts:3-11`). It has no `goals`, `milestones`, or `todos` fields. A
user's milestones live in a separate JSON file keyed by `projectRoot`; their workflow runs live in a
SQLite table keyed by `graph_id`; their documents live in another SQLite table. **Nothing glues
these together as "one project = one cohesive block."**

Phase 7.6 (ADR-0025) plans a session-scoped `goalStore` that does not exist on disk. Phase 7.7
(ADR-0028) plans a Progress Panel widget shell whose `GoalCard` and `TaskChecklist` need an
underlying store that doesn't exist. Phase 14.11 (ADR-0129) plans a `.miton-share.zip` that excludes
Moirai + workflow runs from its payload. Each phase plans a parallel store or assumes a missing one.
None of them owns the cross-surface promotion of the wheel that already ships.

This ADR promotes Moirai from a Developer-surface sub-feature into the cross-surface per-project
goals primitive. It subsumes Phase 7.6 and Phase 7.7 as rendered surfaces over Moirai's API, and
amends Phase 14.11 to share Moirai state.

---

## Decision

**Moirai is the cross-surface per-project goals & todos primitive.** No new `goalStore`; the Phase
7.6 design becomes a thin layer over Moirai's API for session-scoped goal mode. No new
`taskListStore`; the chat `todoTool` routes directly into Moirai's milestone tree. The Phase 7.7
Progress Panel's `GoalCard` and `TaskChecklist` widgets become views over `moiraiStore` rather than
parallel stores. Project State Share (Phase 14.11) is amended to include Moirai state and workflow
runs.

**Locked decisions** (do not amend without a new ADR):

1. **Moirai is the cross-surface per-project primitive.** Every existing and future surface that
   needs goal / task data reads from `moiraiStore`. No parallel store, no shadow state.
2. **Moirai moves from JSON to SQLite** (CatPool, sibling to `workflow_runs`). One schema per
   project, keyed by `loomStore.Project.id` (which equals the absolute path for local folders).
   Read-once dual-write migration of existing `.miton/milestones.json`; JSON writer deleted after
   one release window.
3. **Moirai is keyed by `loomStore.Project.id`, not `projectRoot`.** Two folders of the same project
   share the milestone tree.
4. **`Project.milestoneTreeId: string | null`** is added to `loomStore.Project`. New projects from
   `ensureProjectForWork` / `openProjectFolder` get a tree id at binding time. Legacy projects get a
   tree id lazily on first `bindActiveProject` if their JSON migrates successfully.
5. **The chat `todoTool` routes into Moirai.** The dead `taskListStore.ts` and `TaskListCard.tsx`
   are deleted. `TodoRenderer` reads from Moirai state.
6. **A "Goals" pane joins the ViewSwitcher (six options: Chat · Writer · App designer · Code ·
   Automation · Goals).** Visible at every Agora level. Landed in Phase 15.7.4.
7. **MemoryStore gains `kind: 'goal'`.** A signal watcher scans captured turns for goal-shaped
   language; matches promote to `captureGoal(content, sessionId)`. Opt-in via Settings (off by
   default). GoalsSurface lists these as "Captured goals" with a "Promote to milestone" button.
   Landed in Phase 15.7.5.
8. **Project State Share (Phase 14.11, ADR-0129) includes Moirai + workflow runs.** Outbound:
   `project_milestones` + `project_tasks` (serialised from SQLite to JSON for portability) +
   `workflow_runs` references. Inbound: rehydrate both into project state on import.
9. **Intent classifier gains two routes** for "track my progress" / "what should I do next";
   mixed-intent stays chat; Goals surface wins only when the intent is unambiguous. Landed in Phase
   15.7.8.

---

## Non-goals

- **No renaming of Moirai.** The engine and store keep the codename (Greek, internal per ADR-0032).
  The user-facing label is "Goals". The internal codename survives in package names, file paths, and
  store identifiers.
- **No replacement of the chat `todoTool` semantics.** The tool's action shape (`create` / `update`
  / `delete`) stays. Only the dispatch target changes from a string return to a Moirai task.
- **No UI in this ADR.** This ADR captures the data layer + semantics. The Goals pane UI is Phase
  15.7.4; the captured-goal promotion UI is Phase 15.7.5; the Progress Panel widgets (Phase 7.7)
  land as views over Moirai, not as new stores.
- **No cross-machine sync.** That is Phase 17 (Messaging Gateway, ADR-0116). Project State Share
  (Phase 14.11) handles file-based round-trips.
- **No per-task assigned-to / due-date schema.** Today's `Milestone` + `Task` shape
  (`packages/codex/src/types.ts:65-99`) is preserved. Schema extensions are a separate ADR.

---

## Consequences

- **`moiraiStore.projectRoot` is renamed to `moiraiStore.activeProjectId`.** All 17 consumers (see
  §"Wiring inventory" below) retarget in the same landing-window. The git-context consumers — who
  read `projectRoot` only because the field happened to live on moiraiStore — are routed to a new
  `useActiveProjectPath()` hook in `defaultProject.ts` (returning `useLoomStore(s => s.activeId)`).
  The name "projectRoot" disappears from `moiraiStore`'s public surface.
- **The `loomStore` schema gains a field.** `Project.milestoneTreeId` is `string | null`, default
  `null` for legacy rows. Set at binding time (after the JSON migration completes successfully) or
  on first `createMilestone` for new projects.
- **The auto-bind useEffect lives in `App.tsx`.** It subscribes to `loomStore.activeId` changes via
  vanilla `loomStore.subscribe(...)` (no `subscribeWithSelector` middleware needed since loomStore
  was created without it). Initial bind on mount reads `useLoomStore.getState().activeId`. Cleanup
  is the unsubscribe return.
- **Three colocated test files migrate their mocks** from `useMoiraiStore.projectRoot` to
  `useLoomStore.activeId`: `MoiraiSubtaskList.test.tsx`, `StashDrawer.test.tsx`,
  `GraphView.test.tsx` (the last also mocks `getAutoExecutablePrompts` which is unaffected).
- **Dual-write covers all eight mutations** (not the existing `saveMilestones` which is dead code).
  Each mutation in `moiraiStore.ts` (`setMilestones`, `addMilestone`, `removeMilestone`,
  `toggleTask`, `startTaskAction`, `completeTaskAction`, `setMode`, `markComplete`) wraps `set(...)`
  with a fire-and-forget `void persistAfter(state)` that writes SQLite first (authoritative), JSON
  second (backup). On Rust error, log + continue.
- **The legacy JSON importer is silent-but-visible.** On `bindActiveProject(projectId)`:
  1. `moirai_load_milestones(projectId)` reads SQLite.
  2. If empty (zero milestones): try `<projectRoot>/.miton/milestones.json`. If exists,
     `moirai_run_migration_from_json(projectId, bytes)`.
     - On success: toast "Imported N milestones from your old JSON."; rename JSON to
       `.milestones.json.bak`.
     - On failure: toast "Could not import legacy milestones; your JSON is preserved at <path>."
       (non-blocking); JSON untouched.
  3. Set state from the final SQLite result.
- **Phase 7.6 (ADR-0025) GoalStore is dead.** The GoalStore concept is reframed as a thin adapter
  that wraps Moirai's API for session-scoped goal mode. The outer verify-and-iterate loop is owned
  by [ADR-0207](0207-moirai-long-horizon-goal-loop.md). The `goal://started`, `goal://iteration`,
  `goal://status` events become `moirai` events with the same payload.
- **Phase 7.7 (ADR-0028) Progress Panel consumes Moirai.** GoalCard shows the active milestone (or
  "no goal yet"); TaskChecklist shows the active milestone's open tasks. Both render from
  `moiraiStore`, no new state.
- **Phase 14.11 (ADR-0129) share payload gains Moirai + workflow runs.** Outbound:
  `project_milestones` and `project_tasks` (serialised from SQLite to JSON for portability; the
  columnar SQLite form re-imports identically), plus `workflow_runs.json` (per-graph). Inbound:
  rehydrate into the project's local state. Migration importer is idempotent (`.milestones.json.bak`
  existence check).
- **The chat `todoTool` is on the agent hot path.** Routing it into Moirai is a thin breaking change
  for downstream agents that relied on the v0 string-returning behaviour. Mitigation: the dispatch
  is wrapped in a try/catch; on failure (no active project, import error, etc.) fall back to the
  legacy string return and log a single warning. One-release backwards-compat.

---

## Wiring inventory — 17 moiraiStore consumers retarget in Phase 15.7.2

### Milestone consumers (read `s.milestones`)

| File                                                    | Read             | Mutations | Notes                             |
| ------------------------------------------------------- | ---------------- | --------- | --------------------------------- |
| `components/codex/tabs/MilestonesTab.tsx`               | ✓                | ✓         | Add "no project open" empty state |
| `components/codex/MoiraiSubtaskList.tsx`                | ✓                | –         | Reads project-scoped state now    |
| `components/codex/CodexPane.tsx`                        | ✓ (loading flag) | –         |                                   |
| `components/agent/PreFlightCard.tsx`                    | ✓                | ✓         | Add "no project open" empty state |
| `components/layout/StatusBar.tsx` (line 41-42)          | ✓ (progress)     | –         | Hide chip when no project         |
| `components/orientation/OrientationPanel.tsx` (line 61) | ✓                | –         | Add "no project open" empty state |
| `components/memory/GraphView.tsx` (line 23)             | ✓                | –         | Reads project-scoped state now    |
| `lib/tempestBridge/forgeContext.ts` (line 49)           | ✓                | –         |                                   |
| `lib/codexSignals.ts` (line 9)                          | ✓                | –         |                                   |
| `stores/orientationStore.ts` (line 5, 70)               | ✓                | –         |                                   |

### Git-context consumers (read `s.projectRoot` → re-route to `useActiveProjectPath()`)

| File                                                            | Notes                                                            |
| --------------------------------------------------------------- | ---------------------------------------------------------------- |
| `components/workflow/WorkflowMarketplacePanel.tsx` (line 41)    |                                                                  |
| `components/stash/StashDrawer.tsx` (line 35)                    | Colocated test mocks retarget too                                |
| `components/rewind/RecoveryBanner.tsx` (line 10)                |                                                                  |
| `components/rewind/RewindPanel.tsx` (line 16)                   |                                                                  |
| `components/rewind/StashRecoveryBanner.tsx` (line 8)            |                                                                  |
| `hooks/useRewindBoot.ts` (line 12)                              |                                                                  |
| `lib/tempestBridge/toolDispatch.ts` (lines 293, 351, 815, 1344) | `loadCodex(projectRoot)` becomes `loadCodex(loomStore.activeId)` |

---

## Migration plan (Phase 15.7.3 — Rust)

### SQLite schema (`apps/desktop/src-tauri/src/sql/moirai_schema.sql`)

```sql
CREATE TABLE IF NOT EXISTS project_milestones (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','active','blocked','completed')),
  mode TEXT NOT NULL CHECK (mode IN ('auto','prompt','suggest')),
  blocked_by TEXT,
  target_date INTEGER,
  created_at INTEGER NOT NULL,
  completed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_milestones_project ON project_milestones(project_id);

CREATE TABLE IF NOT EXISTS project_tasks (
  id TEXT PRIMARY KEY,
  milestone_id TEXT NOT NULL,
  title TEXT NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('idle','running','completed')),
  subagent_run_id TEXT,
  started_at INTEGER,
  completed_at INTEGER,
  FOREIGN KEY (milestone_id) REFERENCES project_milestones(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_tasks_milestone ON project_tasks(milestone_id);
```

### Rust Tauri commands (`apps/desktop/src-tauri/src/commands/moirai_persistence.rs`)

- `moirai_load_milestones(project_id: String) -> Result<Vec<Milestone>, String>` (joins tasks)
- `moirai_save_milestones(project_id: String, milestones: Vec<MilestonePayload>) -> Result<(), String>`
  (full replace per project — the dual-write path)
- `moirai_create_task(milestone_id: String, task: TaskInput) -> Result<TaskRow, String>`
- `moirai_update_task(task_id: String, patch: TaskPatch) -> Result<(), String>`
- `moirai_complete_milestone(milestone_id: String) -> Result<(), String>`
- `moirai_run_migration_from_json(project_id: String, json_bytes: Vec<u8>) -> Result<usize, String>`
  (one-shot JSON → SQLite importer; returns rows imported)

### Loader wiring

- `commands/catalogue.rs` `init_cat_schema` — add
  `conn.execute_batch(include_str!("../sql/moirai_schema.sql"))` between the scheduler and aegis
  calls.
- `commands/mod.rs` — `pub mod moirai_persistence;` next to `pub mod automaton_persistence;`.
- `lib.rs:329` registration — register all six commands in the `tauri::generate_handler!` list.

---

## Companion ADRs

- [ADR-0025](0025-long-horizon-goal-mode.md) (Phase 7.6) — Long-Horizon Goal Mode; folds into this
  ADR for the underlying store. Historical only — do not implement against 0025.
- [ADR-0207](0207-moirai-long-horizon-goal-loop.md) — Moirai-backed outer verify-and-iterate Goal
  Loop (development trail Step 20a). Owns the surviving loop / `GOAL_VERIFIED` / `/goal` entry
  semantics previously attributed to ADR-0025.
- [ADR-0028](0028-right-side-progress-panel.md) (Phase 7.7) — Progress Panel; superseded for storage
  UI by Progress Rail / Goals over Moirai. Do not build the five-widget panel against 0028.
- [ADR-0083](0083-editor-polish-agent-transparency.md) (Phase 14.2) — chat-first cluster.
- [ADR-0129](0129-project-state-share.md) (Phase 14.11) — share payload amendment.
- [ADR-0144](0144-hybrid-gpu-rendering-canvas-editor.md) (Phase 14.12) — unaffected.
- [ADR-0145](0145-beginner-chat-first-flow.md) — Beginner chat-first flow; the project becomes a
  goals container at the same time it becomes an auto-created workspace.

## ADR-0196 amendment (2026-07-18)

Moirai remains the sole cross-surface project goals/todos primitive. Goals moves from a peer pane
into the Project area's canonical Goals tab; legacy `goals` routes redirect there. The duplicate
Knowledge → Milestones destination redirects to Goals. The docked Progress Rail remains a
cross-surface projection and does not create another navigation destination or tool scope.

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
