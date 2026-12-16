/**
 * Codex — Project Intelligence types.
 *
 * Source of truth for the four engine modules and re-exported from
 * `packages/shared/index.ts` so the desktop app can consume them through
 * the shared barrel.
 *
 * Per ADR 0009: each domain type lives next to its engine. The shared
 * module re-exports them so the app-layer import surface stays consistent
 * with how every other Miton subsystem is consumed.
 */

// ---------------------------------------------------------------------------
// Codex — Blueprint
// ---------------------------------------------------------------------------

export type BlueprintStatus = 'draft' | 'active' | 'shipped' | 'archived';

export type ComponentKind = 'package' | 'module' | 'service' | 'external';

export interface ComponentNode {
  id: string;
  name: string;
  kind: ComponentKind;
  path?: string;
  description?: string;
}

export type RelationshipKind = 'depends-on' | 'calls' | 'imports' | 'owns';

export interface Relationship {
  from: string;
  to: string;
  kind: RelationshipKind;
}

export interface DesignDecision {
  id: string;
  title: string;
  summary: string;
  date: number;
  adrPath?: string;
}

export interface MilestoneSummary {
  id: string;
  title: string;
  progress: number;
}

export interface ProjectBlueprint {
  id: string;
  projectPath: string;
  title: string;
  status: BlueprintStatus;
  lastUpdated: number;
  components: ComponentNode[];
  relationships: Relationship[];
  decisions: DesignDecision[];
  milestones: MilestoneSummary[];
  rawMarkdown: string;
}

// ---------------------------------------------------------------------------
// Moirai — Milestones & Tasks
// ---------------------------------------------------------------------------

export type MilestoneMode = 'auto' | 'prompt' | 'suggest';

export type MilestoneStatus = 'pending' | 'active' | 'blocked' | 'completed';

export type TaskStatus = 'idle' | 'running' | 'completed';

export interface Task {
  id: string;
  title: string;
  completed: boolean;
  /** E5 artefact provenance — the chat message this task was filed from. */
  sourceMessageId?: string;
  milestoneId: string;
  /** Set when the parent milestone's mode is "auto" and a subagent was spawned. */
  subagentRunId?: string;
  startedAt?: number;
  completedAt?: number;
  status: TaskStatus;
}

export interface Milestone {
  id: string;
  title: string;
  description: string;
  status: MilestoneStatus;
  mode: MilestoneMode;
  /** IDs of milestones that must be `completed` before this one can start. */
  blockedBy: string[];
  tasks: Task[];
  createdAt: number;
  completedAt?: number;
  /** Optional target date in epoch ms. */
  targetDate?: number;
  /**
   * Phase 5 (H5): the chronicle session that created/advanced/closed
   * this milestone. Written at `addMilestone` / `markComplete` time.
   * Null for milestones created before the schema migration.
   */
  sessionId?: string | null;
  /**
   * Phase 5 (H5): the git commit that advanced/closed this milestone.
   * Written from the active repo's HEAD when `markComplete` is called
   * and a project root is bound. Null until then.
   */
  commitRef?: string | null;
  /**
   * Phase 44.3 (ADR-0146 §worktree): the active worktree path when this
   * milestone was created or completed. Null for milestones created
   * before the schema migration or in non-git projects.
   */
  worktreePath?: string | null;
  /**
   * Phase 44.3 (ADR-0146 §worktree): the active branch when this
   * milestone was created or completed. Null for milestones created
   * before the schema migration or in non-git projects.
   */
  worktreeBranch?: string | null;
}

// ---------------------------------------------------------------------------
// Sentinel — Drift alerts
// ---------------------------------------------------------------------------

export type DriftKind =
  | 'stale-doc'
  | 'untested'
  | 'broken-import'
  | 'config-drift'
  | 'blueprint-stale'
  | 'milestone-overdue'
  | 'cve-found'
  | 'insecure-headers'
  | 'malicious-url'
  | 'supply-chain-risk'
  | 'wiki-stale';

export type DriftSeverity = 'low' | 'medium' | 'high';

export interface DriftAlert {
  id: string;
  kind: DriftKind;
  message: string;
  path?: string;
  severity: DriftSeverity;
  createdAt: number;
  dismissedAt?: number;
  resolved: boolean;
}

export interface GitStatusSummary {
  branch: string | null;
  uncommittedFiles: string[];
  ahead: number;
  behind: number;
  isRepo: boolean;
}

export interface GitDiffSummary {
  changedFiles: string[];
  insertions: number;
  deletions: number;
  patch: string;
}

export interface SentinelCveEntry {
  id: string;
  description: string;
  cvssScore: number;
  severity: string;
  publishedAt: string;
}

export interface SentinelObservatoryEntry {
  host: string;
  grade: string;
  score: number;
  testsPassed: number;
  testsTotal: number;
}

export interface SentinelUrlEntry {
  url: string;
  malicious: boolean;
  risk: string;
}

export interface SentinelEmailEntry {
  email: string;
  reputation: string;
  suspicious: boolean;
}

export interface SentinelScanInput {
  blueprint: ProjectBlueprint;
  gitStatus: GitStatusSummary;
  gitDiff: GitDiffSummary;
  repoFiles: string[];
  /** Path of the project root; used in error messages. */
  projectRoot: string;
  /** Existing alerts from the previous scan, including interaction state. */
  existingAlerts: DriftAlert[];
  /** Optional enrichment data for Phase 5.5 sentinel rules. */
  cveEntries?: SentinelCveEntry[];
  observatoryEntries?: SentinelObservatoryEntry[];
  urlEntries?: SentinelUrlEntry[];
  emailEntries?: SentinelEmailEntry[];
  /**
   * Optional wiki version data for 5.26.7 wiki-stale drift rule.
   * The store layer pre-loads the current wiki version summary and passes it
   * here so the pure sentinel engine can evaluate staleness without disk I/O.
   */
  wikiVersion?: {
    generatedAt: number;
    pageSlugs: string[];
  };
}

// ---------------------------------------------------------------------------
// Lantern — Feedback signals
// ---------------------------------------------------------------------------

export type LanternKind =
  'refactor' | 'test-gap' | 'type-error' | 'doc-stale' | 'complexity' | 'convention-violation';

export type LanternPriority = 'low' | 'medium' | 'high';
export type LanternSource = 'conversation' | 'scan' | 'readme';

export interface LanternSignal {
  id: string;
  kind: LanternKind;
  message: string;
  evidence: string;
  source: LanternSource;
  priority: LanternPriority;
  createdAt: number;
  actedOn: boolean;
}

export interface LanternScanInput {
  blueprint: ProjectBlueprint;
  milestones: Milestone[];
  drift: DriftAlert[];
  session?: {
    messageCount: number;
    userMessages: { role: 'user'; content: string }[];
    assistantMessages: { role: 'assistant'; content: string }[];
  };
  /** Pre-computed README coverage; if absent, `scoreReadme` runs internally. */
  readmeScore?: ReadmeScore;
  /** Existing signals (used for dedup). */
  existingSignals: LanternSignal[];
  /** Files in the repo with mtime. If absent, conversation-only mode runs. */
  repoFiles?: { path: string; mtimeMs: number; content: string }[];
  now: number;
}

export interface ReadmeScore {
  totalFiles: number;
  documented: number;
  ratio: number;
  stalePaths: string[];
}

// ---------------------------------------------------------------------------
// Project Intelligence context (Phase 10.7)
// ---------------------------------------------------------------------------

export interface ProjectIntel {
  primaryLanguage: string;
  dependencyGraph: Record<string, string[]>;
  projectType: string;
}

// ---------------------------------------------------------------------------
// Wiki — On-demand project documentation
// ---------------------------------------------------------------------------

export interface WikiGenInput {
  projectRoot: string;
  projectName: string;
  files: string[];
  readme?: string;
  packageJson?: string;
  cargoToml?: string;
  blueprint?: ProjectBlueprint;
  rules?: string[];
  agentsMd?: string;
  now: number;
}

export interface WikiPage {
  slug: string;
  title: string;
  file: string;
  /**
   * Whether this page was rewritten by the LLM enrichment pass (5.26.6,
   * ADR-0148 §4). Skeleton pages are `false`; the wiki store flips a page to
   * `true` after `wiki_enrich_page` returns enriched prose for it.
   */
  enriched?: boolean;
}

export interface WikiManifest {
  id: string;
  generated_at: number;
  language: string;
  pages: WikiPage[];
}

export interface WikiVersion {
  id: string;
  manifest: WikiManifest;
  pages: Record<string, string>;
}

export interface WikiVersionSummary {
  id: string;
  generatedAt: number;
  pageCount: number;
  isCurrent: boolean;
}

/**
 * Enrichment config persisted at `.miton/wiki.json` (ADR-0148 §4). The
 * skeleton engine (5.26.1) never reads this — it is consumed by the wiki
 * store (5.26.3) and the LLM enrichment pass (5.26.6). `apiKeyRef` is a Vault
 * key reference resolved at runtime, never a plaintext key.
 */
export interface WikiEnrichmentConfig {
  model: string;
  baseUrl: string;
  apiKeyRef: string;
}

export interface WikiAutoRegenConfig {
  enabled: boolean;
  onStale: boolean;
  minIntervalMs: number;
  enrich: boolean;
}

export interface WikiConfig {
  enrichment?: WikiEnrichmentConfig;
  autoRegen?: Partial<WikiAutoRegenConfig>;
}

// ---------------------------------------------------------------------------
// Genesis — stack-aware project scaffold (Phase 5.33.1)
// ---------------------------------------------------------------------------

export interface GenesisInput {
  projectRoot: string;
  projectName: string;
  files: string[];
  packageJson?: string | null;
  cargoToml?: string | null;
  pyprojectToml?: string | null;
  existingMitonMd?: string | null;
  existingAgentsMd?: string | null;
  now: number;
}

// ---------------------------------------------------------------------------
// AGENTS.md — auto-generated agent contract (CLI auto docs)
// ---------------------------------------------------------------------------

export interface AgentsMdInput {
  projectRoot: string;
  projectName: string;
  files: string[];
  packageJson?: string | null;
  cargoToml?: string | null;
  pyprojectToml?: string | null;
  existingMitonMd?: string | null;
  existingAgentsMd?: string | null;
  now: number;
}

export interface GenesisFile {
  relativePath: string;
  contents: string;
  skipIfExists: boolean;
}

export interface GenesisScaffold {
  files: GenesisFile[];
}

// ---------------------------------------------------------------------------
// Steering write-back (Phase 5.33.2)
// ---------------------------------------------------------------------------

export interface SteeringWriteBackProposal {
  targetPath: string;
  summary: string;
  proposedContents: string;
  /**
   * The file's text when the proposal was made, or `null` when it did not
   * exist. Applying refuses to overwrite a file whose text has since changed,
   * so a stale proposal cannot erase edits made after it (`PER-17`).
   */
  baseContents: string | null;
  reason: string;
}

// ---------------------------------------------------------------------------
// Artifact delivery (ADR-0222)
// ---------------------------------------------------------------------------

export type ProjectStackKind = 'rust' | 'go' | 'python' | 'node' | 'unknown';

export type ArtifactKind =
  'cli-binary' | 'app-bundle' | 'static-dist' | 'container-image' | 'library';

export interface StackDetection {
  kind: ProjectStackKind;
  releaseCommand: string | null;
  artifactGlobs: string[];
  manifestPath: string | null;
}

export interface ArtifactRecord {
  id: string;
  kind: ArtifactKind;
  relativePath: string;
  absolutePath: string;
  createdAt: number;
  stack: ProjectStackKind;
  buildCommand: string;
}
