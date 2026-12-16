// Types extracted Dec 2026 from Miton's @miton/shared so this chunk stands alone.

export interface CommandDefinition {
  /** Unique identifier / slash command (e.g. "goal", "plan"). */
  name: string;
  /** Human-readable description shown in autocomplete. */
  description: string;
  /** Optional hint for the argument (e.g. "<your goal>"). */
  argumentHint?: string;
  /** System prompt injected when the command is invoked. */
  systemPrompt: string;
  /** Tags for filtering. */
  tags?: string[];
}

export type ExecutionMode = 'chat' | 'confirm' | 'autoedit' | 'plan' | 'fullaccess';

export interface RegistryEntrySource {
  source: RegistrySource;
  /** Plugin ID when source is 'plugin'. */
  pluginId?: string;
  /** When the entry was registered (Unix ms). */
  registeredAt: number;
}

export type RegistrySource = 'builtin' | 'user' | 'plugin' | 'ephemeral';

export interface RoutingDecision {
  model: string;
  provider: string;
  reason: string;
  estimatedCostPerMillionTokens: number;
  /** False when the selected route's catalogue pricing was not published. */
  pricingKnown?: boolean;
  alternativeModels: string[];
  category: TaskCategory;
  profile: number;
  /** Server tools to inject for this run (e.g. OpenRouter Fusion). */
  rawTools?: unknown[];
  /** Whether this decision differs from the previous turn's decision. */
  changed?: boolean;
  /** Total number of candidates considered (before filtering). */
  candidateCount?: number;
  /** Reasons some candidates were filtered out (human-readable). */
  filteredReasons?: string[];
  /** ID of the previous routing decision, for traceability. */
  previousDecisionId?: string;
  /** Cluster key for provider-cluster fallback (canonical model name). */
  providerCluster?: string;
  /** Matched candidate model profile details for downstream feedback loops. */
  candidate?: {
    profile: {
      contextWindow: number;
      capabilities: {
        /** Mirrors ModelCapabilities.supportsPromptCache (ADR-0219). */
        supportsPromptCache: boolean;
      };
    };
  };
  /** ADR-0141: Skill signals that influenced this routing decision. */
  skillInfluences?: SkillRoutingEvidence[];
  /** Auditable score/cost/benchmark evidence for this concrete route. */
  routingEvidence?: RoutingEvidence;
}

export interface Skill {
  meta: SkillMeta;
  /** The markdown body — injected as system prompt context. */
  body: string;
  /** Optional bundled resources for directory-based Skills. */
  resources?: SkillResources;
}

export interface SkillMeta {
  /** Unique identifier derived from the directory or filename (e.g. "code-review"). */
  name: string;
  /** Human-readable description shown in autocomplete. */
  description: string;
  /**
   * Slash command without the leading / (e.g. "review").
   * Optional for directory-based Skills where the name is derived from the
   * directory name. Required for single-file skills.
   */
  slashCommand?: string;
  /** Model routing preference for this Skill. */
  modelPreference?: 'fast' | 'default' | 'reasoning' | 'code';
  /** Tools the Skill requires to function. Descriptive only; see `executionMode`. */
  toolsRequired?: string[];
  /**
   * The strictest execution mode the Skill may run in (ADR-0353 ceiling). A
   * read-only Skill declares `chat`, so the run cannot write or run commands
   * whatever the session's mode.
   */
  executionMode?: ExecutionMode;
  /** Maximum turns the agent may take when running this Skill. */
  maxTurns?: number;
  /** Tags for filtering and discovery. */
  tags?: string[];
  /** Semantic version string (e.g. "1.0.0"). */
  version?: string;
  /** Author or maintainer of the Skill. */
  author?: string;
  /** Broader dependencies the Skill requires (tools, MCP servers, etc.). */
  requires?: string[];
  /**
   * How the Skill body is combined with the existing system prompt.
   * - append: body is appended after the system prompt (default).
   * - replace: body replaces the system prompt entirely.
   * - merge: body is interleaved with the system prompt.
   */
  mode?: 'append' | 'replace' | 'merge';
  /**
   * Explicit allowlist of files the Skill may load from its directory.
   * Only applies to directory-based Skills.
   */
  files?: string[];
  /**
   * When true, the model cannot auto-invoke this Skill — the user must
   * type $skill-name explicitly. Defaults to false.
   */
  disableModelInvocation?: boolean;
  /** ADR-0141: Exact model id this skill prefers for routing bias. */
  preferredModel?: string;
  /** ADR-0141: Task category this skill maps to for routing bias. */
  category?: import('./sessions').TaskCategory;
}

export interface SkillResources {
  /** Executable scripts the Skill can run. */
  scripts?: string[];
  /** Additional markdown/reference files the Skill can cite. */
  references?: string[];
  /** Non-text assets (images, binaries). */
  assets?: string[];
}

export interface SubagentDefinition {
  /** Unique identifier (e.g. "explorer", "verifier"). */
  name: string;
  /** Human-readable label shown in the UI. */
  displayName: string;
  /** Description of what this subagent does. */
  description: string;
  /** Model routing preference. */
  modelPreference?: 'fast' | 'default' | 'reasoning' | 'code';
  /** Tools the subagent may use. */
  toolsAllowed?: string[];
  /** Maximum tokens the subagent may consume. */
  maxTokens?: number;
  /** Maximum output tokens per run (cap enforced by executor). */
  maxOutputTokens?: number;
  /** Hex colour for UI badges (e.g. "#7c3aed"). */
  colour?: string;
  /** Model override key (e.g. "example/model-11"). */
  model?: string;
  /** Explicit model used by inline @mention dispatches. */
  defaultModel?: string;
  /** Optional per-run USD ceiling for providers that expose cost accounting. */
  maxCost?: number;
  /** Whether @mention of this subagent is enabled in chat. */
  mentionable?: boolean;
  /** Whether the orchestrator may auto-delegate to this subagent. */
  autoDelegation?: boolean;
  /** System prompt template — {{task}} is replaced with the actual task. */
  systemPromptTemplate: string;
  /** Tags for filtering. */
  tags?: string[];
  /** Safe contextual role metadata; the full prompt remains session-only. */
  specialistRole?: SpecialistRoleBrief;
  /**
   * ADR-0353 — the subagent's own permission mode. Its effective mode is the
   * stricter of this and the session's; absent means it inherits the session.
   */
  mode?: ExecutionMode;
  /** Ephemeral team identity for diagnostics and cross-surface projections. */
  teamId?: string;
  planId?: string;
}

export type TaskCategory =
  | 'debugging'
  | 'code_generation'
  | 'code_review'
  | 'planning'
  | 'architecture_decision'
  | 'data_analysis'
  | 'creative_writing'
  | 'research'
  | 'simple_chat'
  | 'inline_completion';
