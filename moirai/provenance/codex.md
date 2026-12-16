---
status: live
asOf: 2026-11-30
supersededBy: null
executionAuthority: self
---

<!-- documentation-lifecycle:start -->

> **Lifecycle:** Live authority · **As of:** 2026-11-30.
>
> **Execution authority:** this document.
>
> **Superseded by:** none.

<!-- documentation-lifecycle:end -->

# Codex — Project Intelligence Architecture

> _The living architectural record. Miton's memory of the project — its shape, its progress, its
> health._

> **Current desktop execution:** Codex context is resolved by the renderer host and included in
> typed Rust execution-kernel requests. The package map's `@miton/tempest` entry is the standalone
> compatibility runtime, not the desktop provider owner.

---

## 1. Purpose

Codex is the reason Miton doesn't just help with the current message — it understands the **whole
project**. It is the cohesion layer between:

- **The user** — who needs a single place to see "what is this project, where is it going, is it
  healthy?"
- **The agent** — who needs blueprint context to make architectural decisions and milestone context
  to break work into tracks.
- **The team** — who needs a shareable, version-controlled artifact (`.miton/blueprint.md`,
  `.miton/milestones.json`).

Codex answers four questions:

1. **What is this project?** (Blueprint)
2. **Where are we in the work?** (Moirai milestones)
3. **Is the project drifting?** (Sentinel drift detection)
4. **What is the agent learning?** (Lantern feedback loop)

---

## 2. Subsystem Map

| Subsystem                        | Role                                                    | Engine module                             | Store                                      |
| -------------------------------- | ------------------------------------------------------- | ----------------------------------------- | ------------------------------------------ |
| **Codex** (umbrella)             | Loads/saves project intelligence, owns the sidebar pane | `packages/codex/index.ts`                 | `apps/desktop/src/stores/codexStore.ts`    |
| **Moirai**                       | Milestone + task engine with three execution modes      | `packages/codex/src/moirai.ts`            | `apps/desktop/src/stores/moiraiStore.ts`   |
| **Sentinel**                     | Drift detection (blueprint ↔ git ↔ code)                | `packages/codex/src/sentinel.ts`          | `apps/desktop/src/stores/sentinelStore.ts` |
| **Lantern**                      | Doc-freshness, conversation feedback, README scoring    | `packages/codex/src/lantern.ts`           | `apps/desktop/src/stores/lanternStore.ts`  |
| **Wiki** (ADR-0148)              | On-demand project documentation skeleton + enrichment   | `packages/codex/src/wiki.ts`              | `apps/desktop/src/stores/wikiStore.ts`     |
| **Genesis** (5.33.1)             | Stack-aware MITON.md / rules / README / CI scaffold     | `packages/codex/src/genesis.ts`           | `apps/desktop/src/lib/genesisApply.ts`     |
| **Steering write-back** (5.33.2) | Permissioned steering diff proposers                    | `packages/codex/src/steeringWriteBack.ts` | _Sig UI apply path gated_                  |
| **Wiki refresh** (5.33.3)        | Continuous wiki auto-regen policy                       | `packages/codex/src/wikiRefreshPolicy.ts` | `wikiStore.maybeAutoRegenerate`            |
| **Backend design** (Scope B)     | Canvas → Code backend brief + template hint             | `packages/codex/src/backendDesign.ts`     | `lib/canvasBackendHandoff.ts`              |
| **Artifact delivery** (ADR-0222) | Stack detect + artifact classify/registry               | `packages/codex/src/artifactDelivery.ts`  | `lib/packageProject.ts`                    |
| **Intel**                        | Project-intelligence signals for routing/Forge          | `packages/codex/src/intel.ts`             | `apps/desktop/src/stores/codexStore.ts`    |

Per master plan §13 and Vol II §30.10.

---

## 3. Storage Layout

All Codex state is **per-project** under `${projectRoot}/.miton/`:

```
${projectRoot}/
├── MITON.md                             # Gnosis project context (existing)
├── .miton/
│   ├── rules/                           # Gnosis rules (existing)
│   ├── blueprint.md                     # Codex — human-readable project state
│   ├── milestones.json                  # Moirai — structured tasks
│   ├── drift.json                       # Sentinel — last scan, baseline
│   └── lantern.json                     # Lantern — feedback signals memory
```

The blueprint is a **markdown file** so it can be diffed, reviewed in PRs, and edited directly when
the user wants to reshape the plan. The other three are JSON for deterministic read/write. All four
are gitignored by convention (add `.miton/*.local.json` to project `.gitignore` if you want; the
markdown is safe to commit).

`packages/codex/src/blueprint.ts` defines the round-trip format: a markdown body with optional
YAML-ish frontmatter (title, status, lastUpdated) and inline section markers for `## Components`,
`## Decisions`, `## Milestones`, `## Drift`. The parser is permissive — a hand-written blueprint
with no frontmatter still loads.

---

## 4. Data Model

All types live in `packages/codex/src/types.ts` and are re-exported from `packages/shared` for
app-level access.

```typescript
interface ProjectBlueprint {
  id: string;
  projectPath: string;
  title: string;
  status: 'draft' | 'active' | 'shipped' | 'archived';
  lastUpdated: number;
  components: ComponentNode[];
  relationships: Relationship[];
  decisions: DesignDecision[];
  milestones: MilestoneSummary[];
  rawMarkdown: string; // for round-tripping hand edits
}

interface ComponentNode {
  id: string;
  name: string;
  kind: 'package' | 'module' | 'service' | 'external';
  path?: string;
  description?: string;
}

interface Relationship {
  from: string; // component id
  to: string; // component id
  kind: 'depends-on' | 'calls' | 'imports' | 'owns';
}

interface DesignDecision {
  id: string;
  title: string;
  summary: string;
  date: number;
  adrPath?: string; // docs/decisions/NNNN-*.md
}

interface MilestoneSummary {
  id: string;
  title: string;
  progress: number; // 0..1
}

interface Milestone {
  id: string;
  title: string;
  description: string;
  status: 'pending' | 'active' | 'blocked' | 'completed';
  mode: 'auto' | 'prompt' | 'suggest'; // Moirai execution mode
  blockedBy: string[]; // milestone ids
  tasks: Task[];
  createdAt: number;
  completedAt?: number;
}

interface Task {
  id: string;
  title: string;
  completed: boolean;
  milestoneId: string;
  subagentRunId?: string; // set when mode === "auto" and daemon spawned
}

type DriftKind =
  | 'stale-doc' // doc older than 30 days, no edits
  | 'untested' // ts/rs file added, no test file alongside
  | 'broken-import' // import path resolves to a missing file
  | 'config-drift' // package.json scripts reference missing files
  | 'blueprint-stale' // git diff touches files in blueprint.components
  | 'milestone-overdue'; // milestone past its target date with no progress

interface DriftAlert {
  id: string;
  kind: DriftKind;
  message: string;
  path?: string;
  severity: 'low' | 'medium' | 'high';
  createdAt: number;
  dismissedAt?: number;
  resolved: boolean;
}

interface LanternSignal {
  id: string;
  kind:
    'refactor' | 'test-gap' | 'type-error' | 'doc-stale' | 'complexity' | 'convention-violation';
  message: string;
  evidence: string; // quoted session excerpt or file path
  source: 'conversation' | 'scan' | 'readme';
  priority: 'low' | 'medium' | 'high';
  createdAt: number;
  actedOn: boolean;
}
```

---

## 5. Engine Modules

### 5.1 `blueprint.ts` — Load/parse/serialise

Pure functions. No Tauri, no React, no DOM.

```typescript
function loadBlueprintFromMarkdown(md: string, projectPath: string): ProjectBlueprint;
function serialiseBlueprint(bp: ProjectBlueprint): string;
function defaultBlueprint(projectPath: string): ProjectBlueprint;
function upsertComponent(bp: ProjectBlueprint, c: ComponentNode): ProjectBlueprint;
function upsertDecision(bp: ProjectBlueprint, d: DesignDecision): ProjectBlueprint;
```

`loadBlueprintFromMarkdown` is tolerant: a file with only a `# Title` and a few `## Decisions` lines
still parses. Missing fields get sensible defaults.

### 5.2 `moirai.ts` — Milestone engine

```typescript
type MilestoneMode = 'auto' | 'prompt' | 'suggest';

function createMilestone(input: Partial<Milestone>): Milestone;
function progressOf(m: Milestone): number; // 0..1, task completion ratio
function canStart(m: Milestone, all: Milestone[]): boolean; // blockedBy satisfied
function isOverdue(m: Milestone, now: number): boolean;
function applyTaskToggle(m: Milestone, taskId: string, done: boolean): Milestone;
function applyMode(m: Milestone, mode: MilestoneMode): Milestone;
function nextActionable(all: Milestone[]): Milestone | null; // suggested next milestone
```

`mode` semantics:

- `auto` — when a task becomes "ready" (blockedBy satisfied), Moirai spawns a Daemon via
  `spawnSubagent` from `@miton/subagent`. The task's `subagentRunId` is set so the UI can show
  progress.
- `prompt` — when ready, the system shows a single suggestion chip in the Suggestion Strip: "Start
  milestone 'X'? [Start] [Snooze]". User clicks Start, the daemon is spawned.
- `suggest` — same as `prompt`, but the chip is hidden by default; the user has to open the Codex
  sidebar to see it.

The store (`moiraiStore.ts`) wires `applyMode` to daemon spawning, but the engine itself is pure and
testable.

### 5.3 `sentinel.ts` — Drift detection

```typescript
interface SentinelScanInput {
  blueprint: ProjectBlueprint;
  gitStatus: GitStatusSummary;
  gitDiff: GitDiffSummary;
  repoFiles: string[];
}

interface GitStatusSummary {
  branch: string | null;
  uncommittedFiles: string[];
  ahead: number;
  behind: number;
  isRepo: boolean;
}

interface GitDiffSummary {
  changedFiles: string[];
  insertions: number;
  deletions: number;
  patch: string; // truncated to N lines
}

function scanDrift(input: SentinelScanInput, now: number): DriftAlert[];
```

`scanDrift` returns zero or more alerts. The store deduplicates by `(kind, path)` so repeated scans
don't spam the UI.

Drift rules (initial set):

1. **`blueprint-stale`** (medium) — `gitDiff.changedFiles` overlaps with any
   `blueprint.components[].path`.
2. **`untested`** (medium) — repo file ends in `.ts` / `.rs` and no `*.test.ts` / `*_test.rs` /
   `#[cfg(test)]` reference exists within the same package. Skips `node_modules`, `dist`, `target`.
3. **`config-drift`** (high) — `package.json` `scripts` reference paths that don't exist on disk.
4. **`milestone-overdue`** (low) — milestone has no `completedAt`, no tasks completed, and
   `createdAt` > 14 days ago.

### 5.4 `lantern.ts` — Doc freshness + conversation feedback

```typescript
interface LanternScanInput {
  blueprint: ProjectBlueprint;
  milestones: Milestone[];
  drift: DriftAlert[];
  session?: {
    messageCount: number;
    userMessages: { role: 'user'; content: string }[];
    assistantMessages: { role: 'assistant'; content: string }[];
  };
}

function scanLantern(input: LanternScanInput, now: number): LanternSignal[];

interface ReadmeScore {
  totalFiles: number;
  documented: number;
  ratio: number; // 0..1
  stalePaths: string[]; // files older than 30d with no doc reference
}

function scoreReadme(files: { path: string; mtimeMs: number; content: string }[]): ReadmeScore;
```

Lantern produces signals from three sources, all in one `scanLantern` call:

- **Conversation** — when `session.messageCount >= 10`, analyse the last 20 user/assistant turns.
  Heuristics: three+ consecutive error/correction patterns → `refactor`; "this doesn't work" + final
  happy reply → `complexity`; repeated file mentions without tests → `test-gap`.
- **Scan** — any `DriftAlert` of kind `stale-doc` or `untested` becomes a `doc-stale` or `test-gap`
  signal.
- **Readme** — `scoreReadme` produces a coverage ratio. If `ratio < 0.5`, emit a high-priority
  `doc-stale` signal.

Signals are persisted to `.miton/lantern.json` and deduplicated by `kind + evidence`.

---

## 6. Tauri Commands

New commands in `apps/desktop/src-tauri/src/commands/git.rs`:

```rust
#[derive(Serialize)]
struct GitStatusSummary {
    branch: Option<String>,
    uncommitted_files: Vec<String>,
    ahead: u32,
    behind: u32,
    is_repo: bool,
}

#[derive(Serialize)]
struct GitDiffSummary {
    changed_files: Vec<String>,
    insertions: u32,
    deletions: u32,
    patch: String,
}

#[tauri::command]
async fn git_status(project_root: String) -> MitonResult<GitStatusSummary>;

#[tauri::command]
async fn git_diff(project_root: String, max_patch_lines: Option<u32>) -> MitonResult<GitDiffSummary>;
```

These call `git` via `tokio::process::Command` with a hard 5-second timeout, parse the porcelain
output, and return typed structs. Sentinel uses them.

A pre-existing `run_command` in `commands/shell.rs` is kept for one-off shell use; the typed
commands are the preferred interface for Sentinel and Beacon.

---

## 7. Store Wiring

| Store           | Owns                                              | Persistence                         | Source of truth |
| --------------- | ------------------------------------------------- | ----------------------------------- | --------------- |
| `codexStore`    | active project, blueprint, last-scan timestamps   | read/write `.miton/blueprint.md`    | filesystem      |
| `moiraiStore`   | milestones, tasks, mode, blockedBy, subagentRunId | read/write `.miton/milestones.json` | filesystem      |
| `sentinelStore` | alerts, scan history                              | read/write `.miton/drift.json`      | filesystem      |
| `lanternStore`  | signals, dismissed                                | read/write `.miton/lantern.json`    | filesystem      |

All four stores follow the `setInvoke(fn)` injection pattern (cf. `gnosisStore`, `chronicleStore`)
so they can be tested without a real Tauri runtime.

---

## 8. UI — Codex Pane

`apps/desktop/src/components/codex/CodexPane.tsx` is the sidebar pane rendered when
`uiStore.currentPane === "codex"`. Layout:

```
┌─────────────────────────────────────────────────────────────┐
│  Codex                            [Blueprint ▾]   [Refresh] │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  Sub-tabs:  [Blueprint]  [Milestones]  [Drift]  [Feedback]  │
│                                                             │
│  ─── Blueprint tab ───                                      │
│  Project: /Users/example/my-project                                │
│  Status: active    Last updated: 2h ago                     │
│                                                             │
│  ## Components                                              │
│   • @miton/tempest      (standalone package) packages/tempest/│
│   • @miton/codex        (package)   packages/codex/          │
│   • …                                                       │
│                                                             │
│  ## Decisions                                               │
│   • ADR-0008 Pathfinder capability data                     │
│   • ADR-0007 Monetisation                                   │
│                                                             │
│  ─── Milestones tab ───                                     │
│  Phase 0.5 — Foundation           [3/5]  [auto]   ▰▰▰▱▱    │
│  Phase 4 — Arts & Subagents         [5/5]  [auto]   ▰▰▰▰▰ ✓  │
│  Phase 5 — Project Intelligence   [2/12] [prompt] ▰▱▱▱▱     │
│                                                             │
│  ─── Drift tab ───                                          │
│  ⚠ 1 high   ⚠ 2 medium   ℹ 0 low                           │
│   • [high]   config-drift: scripts.refs missing            │
│   • [medium] blueprint-stale: @miton/codex                   │
│   • [medium] untested: packages/codex/src/blueprint.ts      │
│                                                             │
│  ─── Feedback tab ───                                       │
│  ⚡ Lantern · 3 signals                                    │
│   • [high]   test-gap: 12 new TS files, 0 test files added  │
│   • [medium] doc-stale: README.md hasn't been touched in 45d│
│   • [low]    convention-violation: US spelling in comment   │
└─────────────────────────────────────────────────────────────┘
```

The tab state is local React state (not a store). The four tabs read from their respective stores
and call `loadBlueprint`, `scanDrift`, `scanLantern` on mount and on `[Refresh]`.

### 8.1 Status Bar integration

`StatusBar.tsx` gets two new chips when `currentPane !== "chat"`:

```
[Codex]   Drift: 2  ·  Moirai 8/12  ·  Lantern 3
```

These are clickable: clicking the count jumps to the Codex pane and selects the relevant tab.

### 8.2 Signals integration

Three new `SignalSource`s are registered in `app.tsx` (alongside the existing Beacon/Sentinel/Aegis
sources):

- `codex-milestone` — when a milestone completes, emit a `milestone` signal with
  `actionLabel = "View in Codex"` that switches the pane.
- `codex-drift` — when Sentinel's high-severity count changes, emit a `drift` signal.
- `codex-lantern` — when a new high-priority `LanternSignal` is recorded, emit a `suggestion`
  signal.

The signal types already exist in `signals.ts` (`"milestone" | "drift" | "suggestion"`).

---

## 9. Testing Strategy

- **Engine modules** (`blueprint.ts`, `moirai.ts`, `sentinel.ts`, `lantern.ts`) are pure. Tests live
  in `packages/codex/src/*.test.ts` (co-located) and cover round-trip parse/serialise, blocked-by
  logic, drift rules, lantern heuristics.
- **Stores** are tested in `apps/desktop/src/stores/*.test.ts` with a mock `invoke` function. No
  real filesystem in unit tests.
- **CodexPane** is tested in `apps/desktop/src/components/codex/CodexPane.test.tsx` with
  `@testing-library/react`, asserting: sub-tab switching, milestone completion toggling, alert
  dismissal, signal registration.
- **Tauri commands** are unit-tested in `commands/git.rs` with a temp git repo created via
  `tempfile::tempdir()` and `git init`.

---

## 10. Open Questions

1. **Blueprints in monorepos** — when `projectRoot` is a monorepo root (e.g. `/Users/example/my-project`),
   should the blueprint be at `.miton/blueprint.md` (root) or per-package? Decision: per-repo root.
   Multiple packages share one blueprint.
2. **Lantern LLM calls** — current heuristics are string-based. Future enhancement: call Pathfinder
   with a low-cost model to summarise long sessions. Out of scope for Phase 5.
3. **Multi-user blueprints** — if `.miton/blueprint.md` is gitignored, team members each have their
   own. Decision: keep gitignored by default; users can explicitly add it to their repo. Out of
   scope for Phase 5.

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
