# ADR-0314: E7 fourth slice — the Linear ↔ Moirai two-way sync and the model-reachable `linear_client`

**Status:** Accepted **Date:** 2026-10-22 **Deciders:** James (product), implementer session
**Scope:** Register item 4, Package E — E7's fourth sub-slice: the Linear ↔ Moirai two-way sync and
the model-reachable `linear_client` tool, the two items [ADR-0313](0313-linear-issue-board.md)
parked together under "the Linear ↔ Moirai two-way sync slice, where agent-facing issue updates pay
off". **Evidence:** the sync-slice recon (2026-10-22) — no external-id mapping exists anywhere in
the tree (Moirai tasks/milestones carry only internal provenance: session, commit, worktree,
message), `lib/sync/`'s HLC reconcile is settings-only per-key last-write-wins over opaque strings
with no conflict surface, `moirai_save_milestones` is a full replace per project (so link fields
riding its payloads would be dropped or duplicated by every save), `github_client` is the only
model-reachable tracker tool (raw passthrough), and `packages/linear` pinned only reads plus
`issueUpdate(stateId)` and `commentCreate`. Six product calls were taken 2026-10-22 through the
structured question tool, all settled below: link unit = **both levels** (task ↔ issue _and_
milestone ↔ Linear project roll-up, over the recommended task level alone) · conflicts = **field
last-write-wins + a preserved conflict note**, Linear wins exact ties · creation = **auto-create on
link** (over the recommended explicit push) · tool = **curated verbs** (over raw passthrough) ·
existing tasks on link = **confirm the burst** · roll-up writes = **issues attached + status
mirrored**.

## Context

A user who runs their work in Linear keeps a second copy of it in Miton: goals and to-dos that
mirror issues nobody links by hand. Three facts shaped the fix:

1. **The link is entity-shaped, not key-shaped.** A Moirai task and a Linear issue each carry a
   title and a completion state on two writable ends. Per-key LWW over opaque strings (the
   preference-sync shape) can order writes but cannot show a user what lost, and here a losing edit
   is somebody's work.
2. **One API, two vocabularies, one direction of truth per field.** Linear spells its closed
   workflow state `canceled` (and carries a seventh type, `duplicate`); its project lifecycle is a
   _status_ (`backlog | planned | started | paused | completed | canceled`), not a state. A sync
   that guesses at the values it does not map would write invented truth into a shared team tracker.
3. **Creation is social.** Issues land in a team's shared tracker. Auto-creating silently (or
   retrying a refused creation in a loop) is noise other people see.

## Decision

1. **Link truth lives in its own table, not on the Moirai entities.** `linear_sync_links`
   (`moirai_schema.sql`) is keyed `(entity_kind, entity_id)` and scoped to a Miton project by the
   load/save command argument, and it carries the pair's identity (issue id / identifier / url;
   Linear project id / name), the last-agreed snapshots, the conflict notes, and the row status
   (`linked | remote-missing | create-failed | unlinked`). This deliberately departs from the plan's
   sketch of `Task.linear` / `Milestone.linear` fields: `moirai_save_milestones` is a full replace
   per project, so link fields riding those payloads would be dropped or duplicated by every save,
   and link truth is sync bookkeeping rather than task truth. `moirai_linear_links_load` /
   `moirai_linear_links_save` round-trip it (full replace per project, like the Moirai save), and a
   malformed JSON column degrades to an empty snapshot that forces a fresh agreement rather than
   crashing the sync.

2. **Field-level last-write-wins with preserved losers.** `reconcile.ts` compares each field against
   the last-agreed snapshot: a side that changed since agreement writes its value to the other side;
   when both changed, the newer write wins and **Linear wins exact ties** (it is shared team truth)
   — and the losing edit is kept as a conflict note on the link, rendered on the pair, never
   dropped. Notes are evidence, so they are deduplicated and bounded (newest 20). The local change
   moment is stamped by the observer (`startLinearSync`), the only place that can see when a local
   field moved; the remote moment is `issue.updatedAt`. `lib/sync`'s HLC reconcile is prior art
   only.

3. **Auto-create on link, with one confirmed burst.** Linking a goal lists exactly which issues
   would be created for its existing to-dos and asks once ("Create N issues and link"); after that,
   a to-do created under a linked goal creates its issue automatically — including catch-up on the
   sync run for to-dos created while the app was closed. A `create-failed` row records the provider
   message and suppresses further creation until the user retries deliberately (no retry storm), and
   an `unlinked` row is a tombstone: auto-create never re-creates a severed pair, while the
   confirmed burst may re-link one the user sees on the confirm list.

4. **Both levels of link, with the roll-up owned by the goal.** A task link pairs one to-do with one
   issue (title and completion sync both ways). A milestone link pairs a goal with a Linear project:
   the to-dos' issues attach to the project, and the goal's status mirrors to the project's status
   (`pending → planned`, `active → started`, `blocked → paused`, `completed → completed`; the
   reverse maps `backlog`/`planned → pending`). A milestone link may be **team-only**
   (`linearProjectId: null`): to-dos still auto-create in the team and nothing mirrors. A **fresh
   link's first move is the mirror** (goal → project, via the "never agreed" marker `changedAt: 0`),
   never a pull over the pair the user just made.

5. **Absence and refusal are distinct states.** A linked record is marked `remote-missing` only when
   a **complete** listing proves it is gone (the team's issues under the 100 cap; the workspace's
   projects under the 50 cap) — a capped listing proves nothing and moves nothing, and a provider
   error is recorded as an error, never read as deletion. A deleted remote issue leaves the link
   with its honest state and an unlink offer; this sync never deletes remote data on a local delete
   (a locally deleted to-do drops its link row and leaves the issue alone). Values this build does
   not map refuse rather than guess: Linear's seventh workflow-state type (`duplicate`) derives no
   completion (note kept), and a `cancelled` project status refuses the mirror (note kept, and the
   refusal is earned once, not every run).

6. **`linear_client` is curated verbs, the sync's own write set.** `listTeams`, `listProjects`,
   `listIssues`, `getIssue`, `createIssue`, `updateIssue` (title and/or state), `updateProjectState`
   (status mirror), `postComment`. An unknown verb refuses by naming the supported set; a state move
   resolves through `teamId` + `defaultStateForType` (the same "state id read from the team" rule as
   the board), and a project mirror through `defaultProjectStatusFor`. Raw GraphQL passthrough is
   deliberately absent (`github_client` is the raw precedent; the owner chose least privilege here),
   so the model cannot reach mutations the UI refuses. Registered in `initDesktopRuntime` with
   explicit `ALL_WORKSPACE_MODES` like `github_client`; every call rides `@miton/linear` and the
   accounted `linear_api` proxy, whose operation-kind write gate stands unchanged.

7. **Local pulls write through dedicated Moirai actions.** `moirai_applyLinkedTaskPatch` /
   `moirai_applyLinkedMilestoneStatus` apply tracker pulls to the tasks and goals. They deliberately
   bypass the pause set that gates `moirai_updateAdHocTask`: that set stops _model todo projections_
   from overwriting a user's Stop, and a tracker pull is not a model projection. A refused local
   write is an error on the link, retried next sync, never silently swallowed.

8. **Wire corrections to ADR-0313's pinned documents, found against Linear's published schema.**
   `issueUpdate` takes its id as a **top-level argument** (`issueUpdate(id: $id, input: …)`) — the
   slice-3 pin (`issueUpdate(input: { id … })`) would have failed live and is corrected here, with a
   regression pin that names the shape. New documents are pinned by test the same way:
   `issueUpdateTitle`, `issueCreate(input: { teamId, title, description, projectId })`, `projects`,
   `project(id:)`, `projectStatuses`, and `projectUpdate(id:, input: { statusId })`. The project
   lifecycle is a **status** (`Project.status: ProjectStatus`, `ProjectStatusType` =
   `backlog | planned | started | paused | completed | canceled`), not `Project.state` (deprecated
   upstream); `normaliseProjectStatusType` applies the board's read-only vocabulary rule to it.

## Security

**Dual-surface verification (ADR requirement).** The **WebView surface adds zero `fetch`**: the sync
engine and the tool call `@miton/linear`'s client, whose only transport is the accounted IPC proxy
(`packages/linear/src/client.ts#rawGql`), so the WebView egress choke point is untouched. The **Rust
surface adds zero request sites**: the sync and the tool reuse `linear_api` exactly as ADR-0313
declared it (one `.send()` through `http_util`, `egress::record_response`, the origin pin,
`policy_gate!(ProviderCall)`, the fail-closed GraphQL operation-kind write gate); the only new
commands are SQLite persistence (`moirai_linear_links_load` / `_save`) with no network path. The
**CLI surface was checked, not assumed**: this slice adds no CLI request site and no CLI tool —
`linear_client` is desktop-only by declared scope (below) — so `apps/cli` is unchanged and its
standalone invariants hold. The completeness guards in `lib/egress/egressAccounting.test.ts` hold on
both sides.

**Credential handling.** The sync carries no credential: link rows hold issue and project identity
only, `linearStore.partialize` persists still only `selectedTeamId`, and the token stays in the
Vault (`vault:oauth:linear`, ADR-0313) reaching the renderer only as an error message the provider
itself produced. `api.linear.app` remains booked in the enrichment bucket beside the forge APIs
(ADR-0313).

## Partial scope (declared, with destinations)

- **`projectCreate` in the link picker.** The picker lists the workspace's existing projects; this
  flow never creates a project. Destination: the tracker follow-up slice beside full issue editing.
- **CLI `linear_client` parity.** ~~The tool is desktop-only; a standalone CLI version needs its own
  GraphQL transport over `reqwest` plus `~/.miton` credential sharing. Destination: the CLI slice.~~
  (Closed as [ADR-0324](0324-cli-linear-and-github-instances.md): the shared `LinearTransport` seam
  — one copy of the pinned documents, the desktop on the accounted `linear_api` proxy, the CLI on
  its own fetch transport over the shared `vault:oauth:linear` — and `buildLinearClientTool` as the
  one verb contract both surfaces bind. The ADR-0314 wording "over `reqwest`" was corrected before
  work started: the standalone CLI is Node/TypeScript and has no Rust half.)
- **Full issue editing beyond the synced fields** (description / labels / assignee; free title
  editing outside the sync's own writes). Destination: the register (stays ADR-0313's declared
  item).
- **Linear's seventh workflow-state type (`duplicate`).** ~~Unmapped on the board (Unrecognised
  states column) and undecidable in the sync (a note records it; no completion is derived).
  Destination: the board vocabulary follow-up, beside per-team workflow-state columns.~~ (Closed as
  [ADR-0318](0318-linear-duplicate-and-token-refresh.md): the seventh column beside Cancelled, and
  the sync completes with a kept duplicate-closure note mirroring `cancelled`.)
- **Per-team workflow-state columns** and **auto-refresh on 401** stay ADR-0313's declared items.
- **Live acceptance on a real Linear workspace** (link + burst confirm, auto-create, the status
  mirror, a conflict note, and every tool verb against the documents pinned here) extends ADR-0313's
  entry in the pre-beta manual acceptance register.

## Close-out contract

Every differentiating artifact below carries a non-test production caller; the plumbing (link row →
`linearStore` → engine → client → `linear_api`) rides the declared commands and seam.

- Live artifact:
  `apps/desktop/src-tauri/src/commands/moirai_persistence.rs`#`moirai_linear_links_load` — non-test
  caller required (`apps/desktop/src/stores/linearStore.ts`#`loadLinks`)
- Live artifact:
  `apps/desktop/src-tauri/src/commands/moirai_persistence.rs`#`moirai_linear_links_save` — non-test
  caller required (`apps/desktop/src/stores/linearStore.ts`#`saveLinks`)
- Live artifact: `apps/desktop/src-tauri/src/commands/moirai_persistence.rs`#`load_links_for` —
  non-test caller required (`moirai_linear_links_load`)
- Live artifact: `apps/desktop/src-tauri/src/commands/moirai_persistence.rs`#`save_links_for` —
  non-test caller required (`moirai_linear_links_save`)
- Live artifact: `apps/desktop/src/lib/linearSync/reconcile.ts`#`reconcileTask` — non-test caller
  required (`apps/desktop/src/lib/linearSync/runSync.ts`#`syncOneTask`)
- Live artifact: `apps/desktop/src/lib/linearSync/reconcile.ts`#`reconcileMilestoneStatus` —
  non-test caller required (`apps/desktop/src/lib/linearSync/runSync.ts`#`syncOneMilestone`)
- Live artifact: `apps/desktop/src/lib/linearSync/runSync.ts`#`runLinearSync` — non-test caller
  required (`apps/desktop/src/stores/linearStore.ts`#`syncNow`)
- Live artifact: `apps/desktop/src/lib/linearSync/runSync.ts`#`createIssuesForTasks` — non-test
  caller required (`apps/desktop/src/stores/linearStore.ts`#`linkMilestone`)
- Live artifact: `apps/desktop/src/lib/linearSync/runSync.ts`#`mergeNotes` — non-test caller
  required (`runSync.ts`#`syncOneTask`)
- Live artifact: `apps/desktop/src/lib/linearSync/mapper.ts`#`taskCompletedFromStateType` — non-test
  caller required (`runSync.ts`#`syncOneTask`)
- Live artifact: `apps/desktop/src/lib/linearSync/mapper.ts`#`MILESTONE_TO_PROJECT_STATUS` —
  non-test caller required (`reconcile.ts`#`reconcileMilestoneStatus`)
- Live artifact: `apps/desktop/src/lib/linearSync/rows.ts`#`linkToRow` — non-test caller required
  (`linearStore.ts`#`saveLinks`)
- Live artifact: `apps/desktop/src/lib/linearSync/rows.ts`#`rowToLink` — non-test caller required
  (`linearStore.ts`#`loadLinks`)
- Live artifact: `apps/desktop/src/lib/linearSync/startLinearSync.ts`#`startLinearSync` — non-test
  caller required (`apps/desktop/src/components/App.tsx`)
- Live artifact: `apps/desktop/src/lib/tempestBridge/linearClientTool.ts`#`createLinearClientTool` —
  non-test caller required (`apps/desktop/src/lib/executionRegistry.ts`#`initDesktopRuntime`)
- Live artifact: `apps/desktop/src/stores/projectFileStore.ts`#`moirai_applyLinkedTaskPatch` —
  non-test caller required (`apps/desktop/src/stores/linearStore.ts`#`syncHost`)
- Live artifact: `apps/desktop/src/stores/projectFileStore.ts`#`moirai_applyLinkedMilestoneStatus` —
  non-test caller required (`apps/desktop/src/stores/linearStore.ts`#`syncHost`)
- Live artifact: `packages/linear/src/projects.ts`#`defaultProjectStatusFor` — non-test caller
  required (`apps/desktop/src/lib/linearSync/runSync.ts`#`syncOneMilestone`)
- Live artifact: `packages/linear/src/client.ts`#`LinearClient` — non-test caller required
  (`apps/desktop/src/stores/linearStore.ts` — `loadProjects`, `syncNow`; and
  `apps/desktop/src/lib/tempestBridge/linearClientTool.ts`)
- Live artifact: `apps/desktop/src/components/goals/LinearTaskStatus.tsx`#`LinearTaskStatus` —
  non-test caller required (`apps/desktop/src/components/goals/MilestoneCard.tsx`#`TaskRow`)
- Live artifact: `apps/desktop/src/components/goals/LinearMilestoneBar.tsx`#`LinearMilestoneBar` —
  non-test caller required (`apps/desktop/src/components/goals/GoalsSurface.tsx`#`GoalsSurface`)
- Live artifact: `apps/desktop/src/components/goals/LinkToLinearDialog.tsx`#`LinkToLinearDialog` —
  non-test caller required (`LinearMilestoneBar.tsx`#`LinearMilestoneBar`)

Tests: colocated with every file above — `@miton/linear` (13 new: the corrected `issueUpdate` pin
and its regression guard, the six new pinned documents, project mapping and the read-only status
vocabulary, the new write verbs' success and refusal edges), Rust (4 new: the table and index, the
link round trip, full-replace-per-project scoping, the clean refusals), the sync engine (44 new
across five files: the mapper, the field-LWW reconcile incl. tie-break and fresh-link mirror, the
wire row mapping, the run's pull / push / absence / refusal / cancellation edges, the burst creation
and its suppressions, note dedup, and the observer's auto-create, stamping and rebinding), the store
(12 new: link load, pull and push runs, tombstone, retry, link-with-burst and its first mirror,
auto-create, the severed-pair suppression, and the two Moirai pull actions), the tool (9), and the
UI (19: seventeen across the three new components plus the detail panel's link section) — **101 new
tests**.

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
