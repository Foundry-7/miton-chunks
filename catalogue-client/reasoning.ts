// Extracted Dec 2026 from Miton's @miton/shared (providers.ts) so catalogue-client stands alone.

export const REASONING_EFFORT_ORDER = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const;

export type CanonicalReasoningEffortLevel = (typeof REASONING_EFFORT_ORDER)[number];

export type ReasoningEffortLevel = CanonicalReasoningEffortLevel | (string & {});

export type ModelReasoningOption =
  | { readonly type: 'effort'; readonly values: readonly ReasoningEffortLevel[] }
  | { readonly type: 'toggle' }
  | { readonly type: 'budget_tokens'; readonly min?: number; readonly max?: number };

export function isModelEffortLevel(value: unknown): value is ReasoningEffortLevel {
  return typeof value === 'string' && /^[A-Za-z0-9._+-]{1,32}$/.test(value);
}


export function parseModelReasoningOptions(raw: unknown): ModelReasoningOption[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  if (raw.length === 0) return [];
  const out: ModelReasoningOption[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;
    if (record.type === 'effort') {
      const values = Array.isArray(record.values)
        ? record.values.filter((value): value is ReasoningEffortLevel => isModelEffortLevel(value))
        : [];
      if (values.length > 0) out.push({ type: 'effort', values });
    } else if (record.type === 'toggle') {
      out.push({ type: 'toggle' });
    } else if (record.type === 'budget_tokens') {
      const min =
        typeof record.min === 'number' && Number.isSafeInteger(record.min) && record.min >= 0
          ? record.min
          : undefined;
      const max =
        typeof record.max === 'number' && Number.isSafeInteger(record.max) && record.max >= 0
          ? record.max
          : undefined;
      out.push({
        type: 'budget_tokens',
        ...(min !== undefined ? { min } : {}),
        ...(max !== undefined ? { max } : {}),
      });
    }
  }
  return out.length > 0 ? out : undefined;
}

export type ModelFactSource =
  'official' | 'provider-catalogue' | 'curated' | 'user' | 'inferred' | 'unknown';

export interface ModelRateCard {
  readonly currency: 'USD';
  readonly inputPerMillion: number;
  readonly outputPerMillion: number;
  readonly cacheReadPerMillion?: number | null;
  readonly cacheWritePerMillion?: number | null;
  readonly requestUsd?: number;
  /**
   * Provider usage multiplier. A value of `2` means the provider counts the
   * request as 2x usage, so its effective dollar rate is half the published
   * rate. This is separate from routing or quality multipliers.
   */
  readonly usageMultiplier?: number;
  readonly tiers?: readonly ModelRateTier[];
  readonly source: ModelFactSource;
  readonly sourceUrl?: string;
  readonly verifiedAt?: string;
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

export interface ModelRateTier {
  readonly minimumContextTokens?: number;
  readonly inputPerMillion: number;
  readonly outputPerMillion: number;
  readonly cacheReadPerMillion?: number | null;
  readonly cacheWritePerMillion?: number | null;
}

export interface ModelNativeProfile {
  readonly toolDialect: ToolWireDialect;
  readonly thinkingMode: ThinkingMode;
  readonly defaultThinkingBudget?: number;
  readonly cacheBreakpointPolicy?: CacheBreakpointPolicy;
  readonly cacheTtl?: '5m' | '1h';
  readonly preferTools?: readonly string[];
  readonly avoidTools?: readonly string[];
  readonly defaultSkillPack?: string;
  readonly supportedKnobs?: readonly (keyof ModelKnobs)[];
  /** Seed override for the mutation primitive; absent → family heuristic → `replace`. */
  readonly editDialect?: EditToolDialect;
}

export interface ModelReasoningPolicy {
  readonly mandatory: boolean;
  readonly supportedEfforts: readonly ReasoningEffortLevel[];
  readonly defaultEffort?: ReasoningEffortLevel;
}

export type CacheBreakpointPolicy =
  'system_only' | 'system_and_tools' | 'system_tools_last_stable_turn';

export type EditToolDialect = 'replace' | 'apply-patch' | 'whole-file';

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
   * to OpenAI), and Google/example providers support it. Anthropic and Ollama ignore it.
   * `null` = use provider random (default). Integer = deterministic sampling
   * for reproducibility (5.7.1 decision 9).
   */
  seed?: number | null;
  /**
   * ADR-0259 — example/model-27 answer verbosity (`low | medium | high`). Distinct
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

export type ThinkingMode = 'none' | 'effort' | 'budget_tokens' | 'adaptive';

export type ToolWireDialect =
  | 'anthropic_tool_use'
  | 'openai_function'
  | 'gemini_function'
  | 'ollama_native'
  | 'ollama_prompt_fence'
  | 'openrouter_passthrough';

export type ReasoningEffort = ReasoningEffortLevel | 'undefined';
