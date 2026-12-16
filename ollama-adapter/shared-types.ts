// Types extracted Dec 2026 from Miton's @miton/shared so ollama-adapter stands alone.

export type CanonicalReasoningEffortLevel = (typeof REASONING_EFFORT_ORDER)

export interface LLMProvider {
  readonly info: ProviderInfo;
  /**
   * Stream a completion. Adapters MUST yield at least one chunk and MUST end
   * with either `{type:"done"}` or `{type:"error"}`. They MUST honour
   * `params.signal` and emit a clean `done` on abort.
   */
  stream(params: StreamParams): AsyncGenerator<StreamChunk>;
}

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

export interface ModelKnobs {
  /**
   * Sampling temperature. 0.0–2.0. Provider default if `undefined`. Most
   * providers clamp out-of-range; we surface a "Reset to default" hint rather
   * than hard-erroring (5.7.1 invalid-value rejection applies only when the
   * caller passes `NaN` or a non-number — see `BaseProvider.validateKnobs`).
   */
  temperature?: number;
  /** Hard upper bound on the assistant's emitted tokens. Provider default if `undefined`. */
  maxTokens?: number;
  /** Nucleus-sampling probability mass. 0.0–1.0. Provider default if `undefined`. */
  topP?: number;
  /** OpenAI/OpenRouter penalty on repeated tokens. -2.0–2.0. */
  frequencyPenalty?: number;
  /** OpenAI/OpenRouter penalty on already-used topics. -2.0–2.0. */
  presencePenalty?: number;
  /**
   * Anthropic adaptive-thinking effort, OpenAI o-series effort, and
   * OpenRouter passthrough. `'undefined'` is a valid value — it means
   * "let the provider decide" and is the default.
   *
   * ADR-0256 widened this from `low | medium | high` to the full models.dev
   * vocabulary, and ADR-0330 (register C7) opened it for good: a catalogue
   * `reasoning_options` ladder may name any level and this field carries it
   * end to end (`REASONING_EFFORT_ORDER` is the canonical ordering and
   * budget anchor, not a membership gate). Which subset a given model
   * actually accepts is resolved at the UI edge by
   * `apps/desktop/src/lib/models/reasoningLadder.ts`; cross-model downshift
   * happens in `packages/providers/src/knobs.ts`.
   */
  reasoningEffort?: ReasoningEffort;
  /**
   * Deterministic sampling seed. OpenAI (most models), OpenRouter (passthrough
   * to OpenAI), and Google/Gemini support it. Anthropic and Ollama ignore it.
   * `null` = use provider random (default). Integer = deterministic sampling
   * for reproducibility (5.7.1 decision 9).
   */
  seed?: number | null;
  /**
   * ADR-0259 — example/model-64 answer verbosity (`low | medium | high`). Distinct
   * from `reasoningEffort`: verbosity controls how much prose the model
   * emits, effort controls how hard it reasons. OpenAI only; other providers
   * drop it silently. `'undefined'` is the "let the provider decide"
   * sentinel, matching `reasoningEffort`.
   */
  verbosity?: 'low' | 'medium' | 'high' | 'undefined';
  /**
   * ADR-0259 — OpenAI processing tier. `flex` trades latency for cost on
   * batchable work; `priority` buys lower latency. Provider default when
   * omitted. OpenAI only. `'undefined'` is the "let the provider decide"
   * sentinel.
   */
  serviceTier?: 'auto' | 'default' | 'flex' | 'priority' | 'undefined';
  /**
   * ADR-0259 — whether the model may issue several tool calls in one turn.
   * OpenAI defaults true; surfaced so a host can force serial tool use. Only
   * emitted for providers known to accept the field.
   */
  parallelToolCalls?: boolean;
  /**
   * ADR-0259 — structured-output request. `json_object` asks for plain JSON;
   * `json_schema` additionally pins the schema (OpenAI structured outputs).
   * Emitted only when the model advertises JSON mode.
   */
  responseFormat?:
    { type: 'json_object' } | { type: 'json_schema'; schema: Record<string, unknown> };
  /** Provider-native stop sequences (`stop` on OpenAI-compatible APIs). */
  stopSequences?: string[];
}

export type ModelReasoningOption =
  | { readonly type: 'effort'; readonly values: readonly ReasoningEffortLevel[] }

export interface ModelReasoningPolicy {
  readonly mandatory: boolean;
  readonly supportedEfforts: readonly ReasoningEffortLevel[];
  readonly defaultEffort?: ReasoningEffortLevel;
}

export interface ProviderError {
  message: string;
  /** Optional provider error code (e.g. Anthropic's `rate_limit_error`). */
  code?: string;
  /** HTTP status, if the error originated from a transport-level failure. */
  status?: number;
  /** True when the caller should retry (5xx, 429, network). */
  retryable: boolean;
}

export interface ProviderInfo {
  id: string;
  name: string;
  providerType: ProviderType;
  models: readonly ProviderModel[];
  /** True when the adapter is fully usable without network credentials. */
  requiresCredentials: boolean;
}

export interface ProviderModel {
  id: string;
  displayName: string;
  contextWindow: number;
  maxOutput: number;
  supportsTools: boolean;
  /**
   * Chat-loop audit (R-09): whether `supportsTools` was confirmed by a
   * provider probe (Ollama `/api/show`) rather than a name heuristic. When
   * false or absent, callers should treat tool support as unverified and
   * prefer verified models for fallback routing.
   */
  toolSupportVerified?: boolean;
  supportsImages: boolean;
  supportsThinking: boolean;
  supportsPromptCache: boolean;
  /** Generated catalogue profile id; absent for unverified/custom models. */
  cacheProfileId?: string;
  supportsJsonMode: boolean;
  /** Optional provider billing multiplier, e.g. `2` for a “2x usage” model. */
  usageMultiplier?: number;
  /** Provenance for the context limits shown to users and used by routing. */
  contextSource?: ModelFactSource;
  contextSourceUrl?: string;
  contextVerifiedAt?: string;
  rateCard?: ModelRateCard;
  /**
   * ADR-0259 — the model's models.dev `reasoning_options`, decoded. Adapters
   * consult this to emit the model's own thinking wire shape (Anthropic
   * adaptive vs extended, toggle models, budget models). Absent means the
   * catalogue published nothing; an empty array means it published no
   * drivable control. The two states must not be collapsed.
   */
  reasoningOptions?: readonly ModelReasoningOption[];
  /** ADR-0220 native protocol fallback used when catalogue controls are absent. */
  native?: ModelNativeProfile;
  /** Provider-declared structured reasoning requirements and effort ladder. */
  reasoningPolicy?: ModelReasoningPolicy | null;
  /** Provider-advertised request fields, retained for capability diagnostics. */
  supportedParameters?: readonly string[];
}

export const REASONING_EFFORT_ORDER = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]

export type ReasoningEffortLevel = CanonicalReasoningEffortLevel | (string & {});

export type StreamChunk =
  | { type: 'text'; delta: string }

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

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  /** Provider-neutral cache accounting; flat fields above remain compatible. */
  cache?: import('./cache').CacheUsageBreakdown;
  /**
   * ADR-0259 — tokens the model spent on internal reasoning (OpenAI
   * `output_tokens_details.reasoning_tokens`, Anthropic thinking). Already
   * counted inside `outputTokens`; surfaced separately so cost/latency
   * telemetry can split visible prose from hidden reasoning.
   */
  reasoningTokens?: number;
}

export interface ToolDefinition {
  /** Stable identifier; must match the registry entry. */
  name: string;
  /** Human-readable description shown to the model. */
  description: string;
  /**
   * JSON Schema for the tool's input. We treat the value as `unknown` at the
   * type level; runtime validation lives in `@miton/tools`.
   */
  parameters: Record<string, unknown>;
}

export function isQuotaExhaustedError(
  error: { readonly message: string; readonly status?: number; readonly code?: string } | string,
): boolean {
  const message = (typeof error === 'string' ? error : error.message).toLowerCase();
  const status = typeof error === 'string' ? undefined : error.status;
  const code = typeof error === 'string' ? undefined : error.code?.toLowerCase();
  if (status === 402) return true;
  if (code === 'insufficient_quota' || code === 'quota_exceeded') return true;
  return (
    message.includes('monthly usage limit') ||
    message.includes('usage limit reached') ||
    message.includes('quota exceeded') ||
    message.includes('quota exhausted') ||
    message.includes('billing hard limit') ||
    message.includes('credit balance is too low') ||
    /\bpayment required\b/.test(message)
  );
}

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return value === 'undefined' || isModelEffortLevel(value);
}

export function isToggleOnlyReasoning(
  reasoningOptions: readonly ModelReasoningOption[] | undefined,
): boolean {
  if (reasoningOptions === undefined || reasoningOptions.length === 0) return false;
  const hasToggle = reasoningOptions.some((entry) => entry.type === 'toggle');
  const hasRicher = reasoningOptions.some(
    (entry) => entry.type === 'effort' || entry.type === 'budget_tokens',
  );
  return hasToggle && !hasRicher;
}

export function nearestCanonicalEffort(
  level: ReasoningEffortLevel,
  ladder: readonly ReasoningEffortLevel[] | undefined,
): CanonicalReasoningEffortLevel | null {
  if (isCanonicalReasoningEffort(level)) return level;
  if (ladder === undefined) return null;
  const index = ladder.indexOf(level);
  if (index < 0) return null;
  let best: { level: CanonicalReasoningEffortLevel; distance: number } | null = null;
  for (const [candidateIndex, candidate] of ladder.entries()) {
    if (!isCanonicalReasoningEffort(candidate)) continue;
    const distance = Math.abs(candidateIndex - index);
    if (
      best === null ||
      distance < best.distance ||
      (distance === best.distance && candidateIndex > index)
    ) {
      best = { level: candidate, distance };
    }
  }
  return best?.level ?? null;
}

export function parseTolerantJson(payload: unknown): TolerantJsonResult {
  if (typeof payload !== 'string') {
    return {
      ok: false,
      value: String(payload ?? ''),
      raw: String(payload ?? ''),
      reason: 'not-text',
    };
  }
  const raw = payload;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: false, value: raw, raw, reason: 'empty' };
  if (containsRedactionToken(trimmed)) {
    return { ok: false, value: raw, raw, reason: 'redacted' };
  }
  try {
    return { ok: true, value: JSON.parse(trimmed) as unknown, raw };
  } catch {
    return { ok: false, value: raw, raw, reason: 'invalid' };
  }
}

export function isModelEffortLevel(value: unknown): value is ReasoningEffortLevel {
  return typeof value === 'string' && /^[A-Za-z0-9._+-]{1,32}$/.test(value);
}

export function isCanonicalReasoningEffort(value: unknown): value is CanonicalReasoningEffortLevel {
  return typeof value === 'string' && (REASONING_EFFORT_ORDER as readonly string[]).includes(value);
}

export function containsRedactionToken(value: string): boolean {
  return /(?:\[REDACTED(?::[^\]]*)?\]|\(redacted:[^)]*\))/i.test(value);
}
