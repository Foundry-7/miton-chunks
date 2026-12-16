// Types extracted Dec 2026 from Miton's @miton/shared (packages/shared/src/cache.ts et al.)
// so this chunk stands alone. Original definitions are Miton's; offered under MIT in this repo.

export type CacheBreakpointPolicy =
  'system_only' | 'system_and_tools' | 'system_tools_last_stable_turn';

export interface CacheControlDirective {
  /** Apply to the message at this position (`-1` = system prompt). */
  messageIndex: number;
  /** What to cache. Defaults to the entire message. */
  scope?: 'default' | 'tools';
  ttl?: '5m' | '1h';
}

export interface CachePlan {
  readonly profileId: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly promptCacheKey?: string;
  readonly breakpoints: readonly CacheBreakpoint[];
  /** Provider-specific fields are added only by the matching adapter. */
  readonly providerOptions?: Readonly<Record<string, unknown>>;
  readonly invalidationBoundary?: string;
}

export type CacheTtl = '5m' | '1h' | '30m' | '24h' | 'in-memory' | 'provider-default';

export interface Message {
  role: Role;
  content: string;
  /** Exact route used for a generated response, when the host can identify it. */
  modelAttribution?: MessageModelAttribution;
  /**
   * Required for `role: "tool"` messages — the id of the tool_use block this
   * result corresponds to.
   */
  toolCallId?: string;
  /**
   * Image blocks on a user turn (composer fusion) or a tool result
   * (`preview_screenshot`, `ocr_image`, …). Additive and optional so every
   * existing text-only code path (persistence, condensation, truncation,
   * search) is unaffected. `data` is raw base64, no `data:` URI prefix.
   */
  images?: ImageBlock[];
  /**
   * Message-attached media by local path (E5 / ADR-0308) — the composer's
   * video (and other media) attachments. Only the path and MIME type ride the
   * journal; the renderer reads the bytes when it paints. Additive and
   * optional like `images`.
   */
  attachments?: MessageAttachment[];
  /**
   * Small structured payload a host-backed tool attached to its result for a
   * renderer surface (E1 / ADR-0303 `render_page`, specialist synthesis
   * packets). The model never sees it — provider context is built from
   * `content` alone — and it is durable with the kernel journal copy of the
   * tool result. Renderers narrow the bag themselves; unknown kinds are
   * ignored.
   */
  structured?: Record<string, unknown>;
  /**
   * Tool calls requested by the assistant in this turn. Populated when
   * `role: "assistant"` and the model emitted one or more tool_use blocks.
   */
  toolCalls?: ToolCall[];
  /**
   * ADR-0113 — typed in-flight state for this message's tool calls.
   * Present on the assistant message that made the call; the renderer
   * dispatches on it (ToolCard / ActivityBlock family).
   */
  toolPart?: ToolPart;
  /**
   * Interleaved conversational segments within one turn: alternating narrative
   * prose and action groups. When present, the renderer projects actions directly
   * beneath the prose that introduced them.
   */
  segments?: TranscriptSegment[];
  /**
   * Name of the assistant (model) that produced the message. Useful for
   * multi-model routing and audit logging.
   */
  name?: string;
  /**
   * A message the host wrote to drive the agent, not something the user typed
   * or the model said. The build loop re-prompts on every iteration, and
   * without this each iteration would post "Continue building…" into the
   * transcript as if the user had sent it. Internal messages still go to the
   * model — they are hidden from the transcript only.
   */
  internal?: boolean;
  /**
   * Title of the accepted plan step that was in progress when this assistant
   * segment opened. Recorded at the split rather than inferred later, because
   * the step in progress is only knowable while the run is happening.
   *
   * Purely a grouping key for the transcript's plan spine — never a filter.
   * A segment with no step (ordinary chat, or a build that ran ahead of its
   * task list) still renders; it simply groups outside the spine.
   */
  planStepTitle?: string;
  /**
   * Inline result payload for a synthetic assistant message produced by a
   * subagent `@<name>` dispatch. Undefined for user, system, and tool
   * messages and for assistant messages not produced by a subagent.
   * Added by Phase 5.10.4 (ADR-0100).
   */
  subagent?: SubagentInlineResult;
  /** Provider-supplied pre-response reasoning, when available. */
  thinking?: string;
  /**
   * Provider-owned structured reasoning metadata. Retained only when the
   * assistant turn made tool calls so exact provider replay remains possible.
   */
  reasoningDetails?: ProviderReasoningDetail[];
  /**
   * Phase 5.12 (ADR-0098): populated on a tool-result message when
   * `truncateResult()` shortens the raw result before the model sees
   * it. `null` means truncation ran but did nothing; `undefined`
   * means the message pre-dates Phase 5.12 (legacy rows) or the
   * message is not a tool result. The model never sees this field;
   * the renderer does. Aegis runs upstream of `truncateResult()` on
   * the untruncated result.
   */
  truncation?: TruncationResult | null;
  /**
   * Phase 5.18 (ADR-0133): populated on the assistant message produced by a
   * Draft + Critique Cascade turn. Carries the internal draft (preserved for
   * debugging per locked choice 4 — the user never sees it), the two models,
   * and the cost accounting so the `RosterTrace` `cascade:` badge can show
   * the mode and the cost delta vs a single premium-model call. Undefined for
   * every non-cascade message.
   */
  cascade?: CascadeTurnInfo;
  /** C23d — populated on the assistant message produced by native Fusion. */
  fusion?: FusionTurnInfo;
  /**
   * Phase 5.22 (ADR-0137): populated when in-stream downshift fired on this
   * turn. Carries the underperformance reason, the failing model, and the
   * next-best model so the `RosterTrace` `downshift:<reason>` badge can render.
   * Undefined when downshift did not fire.
   */
  downshift?: DownshiftTurnInfo;
  /**
   * Phase 5.32.1 (ADR-0208 §5.32.1) — populated on the assistant message that
   * follows one or more Anvil recovery hints. Each entry is one hint fired
   * by the repeated-failure interceptor during the turn leading up to this
   * message; the `RosterTrace` renders an `anvil-hint:N` badge with a
   * popover listing every hint and a Settings deep-link to toggle hints off.
   * `undefined` means no Anvil hint fired on the turn that produced this
   * message (the common case — under 1% of turns).
   *
   * The agent already saw these hints (they were injected into the system
   * block of subsequent turns), so the persistence is purely so the
   * renderer can show the user *why* a turn's behaviour changed.
   *
   * Mutable (not `readonly`) so it survives `zustand/middleware/immer`
   * drafts; see `Message.downshift` and `Message.truncation` for the same
   * pattern.
   */
  anvilHints?: AnvilHintMessage[];
  /**
   * Phase 20.1.4 (ADR-0180) — populated on the assistant message produced
   * by a Parallel-Agent Research run. Carries the per-source attribution
   * the orchestrator's synthesiser extracted, the per-sub-task summaries,
   * the depth the run was scoped to, and the totals the renderer needs to
   * draw the canonical "Wide Research" header (`taskCount` parallel
   * sub-tasks → `succeeded` succeeded, `failed` failed or skipped). The
   * synthesiser's report text is the assistant `content`; this extension
   * is the structured substrate the `ResearchRenderer` reads.
   *
   * `undefined` for every non-research message. Mutable (not `readonly`)
   * for the same `zustand/middleware/immer` reason as `anvilHints` /
   * `cascade` / `truncation` / `downshift`.
   */
  research?: ResearchMessageExtension;
  /** Distinguishes an instruction applied to an active run from a new turn. */
  steering?: SteeringMessageExtension;
  /**
   * ADR-0267 — session artefact for a working surface that split from this
   * turn (Plan Accept). The chip lives on the originating message; expand /
   * merge layout is ephemeral in `uiStore`.
   */
  artefact?: SessionArtefact;
  /** Durable, user-visible summary generated when an accepted build settles. */
  buildSummary?: BuildSummaryExtension;
  /** Legacy marker for a retired host-generated build-progress row. */
  buildProgress?: BuildProgressExtension;
}

export interface ResolvedCacheProfile extends CacheCapabilityProfile {
  readonly providerId: string;
  readonly modelId: string;
  readonly source: CacheProfileSource;
  readonly confidence: CacheProfileConfidence;
}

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

export interface SharedSpendHeadroom {
  status: 'normal' | 'warning' | 'critical';
  ratio: number;
  usedUsd: number;
  budgetUsd: number;
  projectedOverageDay?: number;
}

export interface StreamParams {
  model: string;
  messages: Message[];
  system?: string;
  tools?: ToolDefinition[];
  maxTokens?: number;
  temperature?: number;
  /**
   * Phase 5.7 (ADR-0096): per-turn model knobs. Subset of fields the active
   * provider actually supports is emitted by `BaseProvider.buildRequest()`;
   * unsupported fields are silently dropped (5.7.1 decision 3). See
   * `ModelKnobs` for per-field semantics; the per-provider coverage table in
   * the ADR pins which fields each adapter emits.
   */
  knobs?: Partial<ModelKnobs>;
  /** Optional cache-control hint forwarded to providers that support it. */
  cacheControl?: CacheControlDirective[];
  /** Provider-specific escape hatch; shape is intentionally `unknown`. */
  providerOptions?: Record<string, unknown>;
  /**
   * Raw tool definitions passed verbatim to the provider wire format.
   * Used for OpenRouter server tools (e.g. `{ type: "openrouter:fusion" }`)
   * which do not follow the standard OpenAI function-tool schema.
   * Adapters MUST merge these into the request body alongside converted
   * function tools when present.
   */
  rawTools?: unknown[];
  /** Cooperative abort signal — adapter must drain and emit `{type:"done"}`. */
  signal?: AbortSignal;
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

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  /** Provider-neutral cache accounting; flat fields above remain compatible. */
  cache?: CacheUsageBreakdown;
  /**
   * ADR-0259 — tokens the model spent on internal reasoning (OpenAI
   * `output_tokens_details.reasoning_tokens`, Anthropic thinking). Already
   * counted inside `outputTokens`; surfaced separately so cost/latency
   * telemetry can split visible prose from hidden reasoning.
   */
  reasoningTokens?: number;
}

export const UNKNOWN_CONTEXT_WINDOW_TOKENS = 32_000;

export type CacheAccountingSource = 'provider-reported' | 'estimated' | 'unavailable';

export interface CacheUsageBreakdown {
  /** Full provider-reported prompt count, including hits and writes. */
  readonly totalPromptTokens: number;
  readonly cacheHitTokens: number;
  readonly cacheWriteTokens: number;
  /** Tokens charged at the ordinary input rate. */
  readonly cacheMissTokens: number;
  readonly accountingSource: CacheAccountingSource;
  readonly profileId?: string;
}
