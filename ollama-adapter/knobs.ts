/**
 * Per-turn model knob plumbing — per-provider subset emission
 * (Phase 5.7 — ADR-0096).
 *
 * Each provider `buildRequest()` reads `params.knobs` (a `Partial<ModelKnobs>`)
 * and emits only the field subset the active provider supports. Unsupported
 * fields are silently dropped (5.7.1 decision 3 — "Unsupported fields are
 * silently dropped, never errored"). The popover (5.7.4) shows the
 * per-provider availability hint as a separate signal so the user knows
 * which fields actually matter for the active model.
 *
 * Pure helpers. The helpers reject only the invalid-input cases called out
 * in the ADR's acceptance criteria — `NaN` and non-number values —
 * because those are the only failure modes that would not silently be
 * honoured by the receiving provider. Out-of-range values are NOT rejected
 * (5.7.1 invalid-value rejection): the user's intentional `temperature: 3.0`
 * is forwarded as-is and the provider clamps; an accidental non-numeric
 * value throws so we don't ship `NaN` to the wire.
 *
 * The per-provider coverage table pinned by the ADR:
 *
 *   | Provider      | T | M | P | F | R | Effort | Seed |
 *   |---------------|---|---|---|---|---|--------|------|
 *   | Anthropic     | ✅ | ✅ | ✅ | ❌ | ❌ | ✅     | ❌   |
 *   | OpenAI        | ✅ | ✅ | ✅ | ✅ | ✅ | ✅     | ✅   |
 *   | Google/Gemini | ✅ | ✅ | ✅ | ❌ | ❌ | ❌     | ✅   |
 *   | OpenRouter    | ✅ | ✅ | ✅ | ✅ | ✅ | ✅     | ✅   |
 *   | Ollama        | ✅ | ✅ | ✅ | ❌ | ❌ | ❌     | ✅   |
 *   | OpenCode      | ✅ | ✅ | ✅ | ❌ | ❌ | ❌     | ❌   |
 *
 *   T  = temperature, M = maxTokens, P = topP,
 *   F  = frequencyPenalty, R = presencePenalty,
 *   Effort = reasoningEffort, Seed = seed.
 *
 * ADR-0328 extended the table where the wires accept more than the seven
 * columns above: `stopSequences` now compiles on Anthropic (`stop_sequences`),
 * OpenAI/OpenRouter (`stop`), Gemini (`stopSequences`) and Ollama
 * (`options.stop`); `responseFormat` compiles on Gemini
 * (`responseMimeType`/`responseSchema`) and Ollama (`format`) as well as the
 * OpenAI family. The kernel boundary (`execution_kernel/provider.rs`,
 * a named cross-language mirror of these emitters) marks the remaining
 * drops explicitly instead of making them silently.
 *
 * Each helper mutates the passed `body` in place and returns it for
 * chaining. Inputs validated separately via `validateKnobs` so callers
 * can short-circuit on invalid input before the body is JSON-stringified.
 */

import {
  isReasoningEffort,
  isToggleOnlyReasoning,
  nearestCanonicalEffort,
  REASONING_EFFORT_ORDER,
  type CanonicalReasoningEffortLevel,
  type ModelKnobs,
  type ModelReasoningOption,
  type ProviderModel,
  type ReasoningEffortLevel,
} from './shared-types';

/** Tight variant — every field is optional but the shape is closed. */
export type KnobSubset = Partial<ModelKnobs>;

type ReasoningModelFacts = Pick<ProviderModel, 'reasoningOptions' | 'reasoningPolicy'>;

function advertisedReasoningEfforts(
  model: ReasoningModelFacts | undefined,
): readonly ReasoningEffortLevel[] | undefined {
  if (model === undefined) return undefined;

  const optionEfforts = model.reasoningOptions
    ?.filter(
      (entry): entry is Extract<ModelReasoningOption, { type: 'effort' }> =>
        entry.type === 'effort',
    )
    .flatMap((entry) => entry.values);
  // A published empty list means the model exposes no reasoning control. It
  // is not absent metadata: preserve no session effort rather than sending a
  // value the catalogue explicitly says cannot be driven.
  if (model.reasoningOptions !== undefined && model.reasoningOptions.length === 0) return [];
  if (optionEfforts !== undefined && optionEfforts.length > 0) {
    return [...new Set(optionEfforts)];
  }

  const policyEfforts = model.reasoningPolicy?.supportedEfforts;
  return policyEfforts !== undefined && policyEfforts.length > 0 ? policyEfforts : undefined;
}

/**
 * Keep a session-wide reasoning knob inside the selected model's own ladder.
 *
 * The settings union deliberately contains every level any model may offer,
 * but a request is built after routing and can therefore land on a model with
 * a narrower ladder. Providers such as OpenRouter reject an out-of-ladder
 * value instead of ignoring it. Preserve the strongest supported level that
 * does not exceed the requested level; omit an unsupported disable request so
 * the provider can apply its documented default.
 *
 * ADR-0330 (register C7) — the vocabulary is open, so a non-canonical
 * requested level has no rank on `REASONING_EFFORT_ORDER`. When the target
 * model does not advertise it either, the conservative fallback is the
 * model's own advertised `defaultEffort`, else the knob is omitted and the
 * provider default applies (deliberate asymmetry with the canonical
 * downshift, recorded in ADR-0330's partial scope).
 */
export function normaliseReasoningEffortForModel(
  effort: ModelKnobs['reasoningEffort'],
  model: ReasoningModelFacts | undefined,
): ModelKnobs['reasoningEffort'] {
  if (effort === undefined || effort === 'undefined' || model === undefined) return effort;

  const supported = advertisedReasoningEfforts(model);
  // An absent ladder is unknown, not an assertion that the model has no
  // reasoning control. Preserve the session value until a catalogue refresh
  // supplies structural facts for this model.
  if (supported === undefined) return effort;
  if (supported.includes(effort)) return effort;
  if (effort === 'none') return undefined;

  const requestedIndex = (REASONING_EFFORT_ORDER as readonly string[]).indexOf(effort);
  if (requestedIndex === -1) {
    const fallback = model.reasoningPolicy?.defaultEffort;
    return fallback !== undefined && supported.includes(fallback) ? fallback : undefined;
  }
  const lowerOrEqual = supported
    .filter((candidate) => {
      const candidateIndex = (REASONING_EFFORT_ORDER as readonly string[]).indexOf(candidate);
      return candidateIndex !== -1 && candidateIndex <= requestedIndex;
    })
    .sort(
      (left, right) =>
        (REASONING_EFFORT_ORDER as readonly string[]).indexOf(right) -
        (REASONING_EFFORT_ORDER as readonly string[]).indexOf(left),
    );
  return lowerOrEqual[0];
}

/** Apply the model-specific reasoning ladder without mutating session state. */
export function normaliseKnobsForModel(
  knobs: KnobSubset | undefined,
  model: ReasoningModelFacts | undefined,
): KnobSubset | undefined {
  if (knobs === undefined) return undefined;
  const effort = normaliseReasoningEffortForModel(knobs.reasoningEffort, model);
  if (effort === knobs.reasoningEffort) return knobs;

  const normalised: KnobSubset = { ...knobs };
  if (effort === undefined) delete normalised.reasoningEffort;
  else normalised.reasoningEffort = effort;
  return normalised;
}

/**
 * Reject only the inputs that would be unsafe to ship to the wire. Out-of-
 * range numeric values (e.g. `temperature: 3.0`) are forwarded as-is; the
 * provider clamps. `NaN` is rejected because it's never a valid sampling
 * value. Non-number values are rejected because the type system already
 * catches the common cases but a cast slip-through should not reach the
 * provider.
 *
 * Returns the cleaned subset (same reference; throws on invalid input).
 */
export function validateKnobs(knobs: KnobSubset | undefined): KnobSubset | undefined {
  if (knobs === undefined) return undefined;
  const numericKeys: Array<keyof KnobSubset> = [
    'temperature',
    'maxTokens',
    'topP',
    'frequencyPenalty',
    'presencePenalty',
    'seed',
  ];
  for (const key of numericKeys) {
    const value = knobs[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || Number.isNaN(value)) {
      throw new Error(`ModelKnobs.${key} must be a finite number, received ${String(value)}`);
    }
  }
  const effort = knobs.reasoningEffort;
  if (effort !== undefined && !isReasoningEffort(effort)) {
    throw new Error(
      `ModelKnobs.reasoningEffort must be a well-formed level name or the 'undefined' sentinel, received ${String(effort)}`,
    );
  }
  if (knobs.stopSequences !== undefined) {
    if (
      !Array.isArray(knobs.stopSequences) ||
      knobs.stopSequences.some((item) => typeof item !== 'string')
    ) {
      throw new Error('ModelKnobs.stopSequences must be an array of strings');
    }
  }
  return knobs;
}

/**
 * ADR-0259/0330 (register C6) — toggle-only thinking models (Qwen3 hybrid,
 * Kimi K2.6) do not accept `reasoning_effort`; their dial is a boolean
 * `enable_thinking`. When the catalogue says a model exposes only a toggle,
 * translate the user's effort selection into that field and drop the effort
 * field. One rule for every OpenAI-compatible knob emission: the OpenAI
 * adapter and the OpenCode chat wrapper both run it after their emitters, so
 * a second emission pass can never resurrect `reasoning_effort` alongside
 * the boolean. Mirrored by the kernel's `apply_reasoning_policy`
 * (`ExecutionReasoningPolicy.thinking_mode == 'toggle'`).
 */
export function applyToggleOnlyThinking(
  body: Record<string, unknown>,
  knobs: KnobSubset | undefined,
  reasoningOptions: readonly ModelReasoningOption[] | undefined,
): Record<string, unknown> {
  if (!isToggleOnlyReasoning(reasoningOptions) || knobs?.reasoningEffort === undefined) {
    return body;
  }
  delete body.reasoning_effort;
  if (knobs.reasoningEffort !== 'undefined') {
    body.enable_thinking = knobs.reasoningEffort !== 'none';
  }
  return body;
}

/**
 * Anthropic: temperature / maxTokens / topP / reasoningEffort only.
 * `frequencyPenalty`, `presencePenalty`, and `seed` are silently dropped.
 *
 * ADR-0259 — the thinking wire shape depends on what the model actually
 * accepts (there is no single Anthropic "effort" field):
 *
 *   - adaptive models (Claude 4.6+, effort-only `reasoning_options`):
 *     `thinking: { type: 'adaptive' }` + `output_config: { effort }`.
 *   - extended-thinking models (`budget_tokens` in `reasoning_options`):
 *     `thinking: { type: 'enabled', budget_tokens }`; Opus 4.5 additionally
 *     accepts `output_config.effort`, so models advertising both get both.
 *   - unknown models: `output_config.effort` alone — current Claude
 *     defaults to adaptive thinking when the `thinking` block is absent,
 *     and older models ignore the field. The previous `thinking: { effort }`
 *     shape was never a valid Anthropic field.
 *
 * `native` carries the ADR-0220 profile (`thinkingMode`,
 * `defaultThinkingBudget`) threaded via `providerOptions.mitonNative`;
 * `reasoningOptions` is the catalogue's structural authority and wins when
 * present. When the user sets `reasoningEffort: 'undefined'` we omit the
 * thinking block entirely — providers default to no-thinking for
 * non-thinking models and to adaptive thinking for Claude 4 when absent.
 */
export interface AnthropicNativeThinking {
  readonly thinkingMode?: import('./shared-types').ThinkingMode;
  readonly defaultThinkingBudget?: number;
  readonly reasoningOptions?: readonly ModelReasoningOption[];
  /** The model's published output limit — bounds the reasoning headroom. */
  readonly outputLimit?: number;
}

/**
 * Deterministic level → token-budget table for extended-thinking models —
 * the canonical ladder's pricing (ADR-0259/0330). A non-canonical
 * catalogue level is priced through `nearestCanonicalEffort` and, when no
 * mapping exists, falls back to `DEFAULT_LEVEL_BUDGET` (marked kernel-side,
 * never silent).
 */
const ANTHROPIC_LEVEL_BUDGET: Record<CanonicalReasoningEffortLevel, number> = {
  none: 0,
  minimal: 1024,
  low: 2048,
  medium: 8192,
  high: 16384,
  xhigh: 24576,
  max: 32768,
};

/** The unpriced-level fallback, matching Rust `DEFAULT_LEVEL_BUDGET`. */
const DEFAULT_LEVEL_BUDGET = 8192;

/**
 * Resolve the effective Anthropic thinking mode for a model. Catalogue
 * `reasoning_options` win (structural authority); the ADR-0220 native
 * profile is the fallback. When neither is present the mode is `unknown`
 * and only `output_config.effort` is emitted — no `thinking` block — which
 * is the safest shape: current Claude defaults to adaptive thinking when the
 * block is absent, and older models ignore `output_config`.
 */
function resolveAnthropicThinkingMode(
  native?: AnthropicNativeThinking,
): 'none' | 'adaptive' | 'budget_tokens' | 'effort_and_budget' | 'unknown' {
  const options = native?.reasoningOptions;
  if (options !== undefined && options.length > 0) {
    const hasEffort = options.some((entry) => entry.type === 'effort');
    const hasBudget = options.some((entry) => entry.type === 'budget_tokens');
    if (hasEffort && hasBudget) return 'effort_and_budget';
    if (hasEffort) return 'adaptive';
    if (hasBudget) return 'budget_tokens';
    // `toggle`-only rows: thinking on means the model's own default mode.
    if (options.some((entry) => entry.type === 'toggle')) return 'adaptive';
    return 'none';
  }
  const mode = native?.thinkingMode;
  if (mode === undefined) return 'unknown';
  if (mode === 'budget_tokens') return 'budget_tokens';
  if (mode === 'none') return 'none';
  // 'effort' is the legacy ADR-0220 label for Anthropic; the wire field it
  // maps to on current models is adaptive thinking.
  return 'adaptive';
}

function budgetTokensForLevel(
  level: ReasoningEffortLevel,
  maxTokens: number | undefined,
  native?: AnthropicNativeThinking,
): number | null {
  const budgetOption = native?.reasoningOptions?.find(
    (entry): entry is Extract<ModelReasoningOption, { type: 'budget_tokens' }> =>
      entry.type === 'budget_tokens',
  );
  const floor = budgetOption?.min ?? 1024;
  const ceiling = budgetOption?.max ?? native?.defaultThinkingBudget ?? 32768;
  // ADR-0330 (register C7) — nearest-level pricing for the open vocabulary.
  const ladder = native?.reasoningOptions
    ?.filter(
      (entry): entry is Extract<ModelReasoningOption, { type: 'effort' }> =>
        entry.type === 'effort',
    )
    .flatMap((entry) => entry.values);
  const priced = nearestCanonicalEffort(level, ladder);
  const tableValue = priced === null ? undefined : ANTHROPIC_LEVEL_BUDGET[priced];
  let budget = Math.min(Math.max(tableValue ?? DEFAULT_LEVEL_BUDGET, floor), ceiling);
  // `budget_tokens` must stay below `max_tokens` — clamp, then bail when the
  // cap leaves no room for the minimum budget.
  if (maxTokens !== undefined) {
    budget = Math.min(budget, maxTokens - 1);
    if (budget < floor) return null;
  }
  return budget;
}

export function emitAnthropicKnobs(
  body: Record<string, unknown>,
  knobs: KnobSubset | undefined,
  native?: AnthropicNativeThinking,
): Record<string, unknown> {
  if (knobs === undefined) return body;
  if (knobs.temperature !== undefined) body.temperature = knobs.temperature;
  if (knobs.maxTokens !== undefined) {
    body.max_tokens = knobs.maxTokens;
  }
  if (knobs.topP !== undefined) body.top_p = knobs.topP;
  // ADR-0256 — forward whichever level the model advertised. The picker only
  // offers values from that model's own `reasoning_options` ladder, so
  // allow-listing three literals here would silently drop a legitimate
  // `max` or `minimal` the user just selected.
  if (knobs.reasoningEffort !== undefined && knobs.reasoningEffort !== 'undefined') {
    const level = knobs.reasoningEffort;
    const mode = resolveAnthropicThinkingMode(native);
    // ADR-0391 — thinking counts inside `max_tokens`, so the visible cap gets
    // the level's thinking budget on top (bounded by the model's own limit)
    // instead of reasoning eating the answer. Named mirror of
    // `turn_output_cap` in the Rust execution kernel.
    const visibleCap = typeof body.max_tokens === 'number' ? body.max_tokens : undefined;
    const headroom = mode === 'none' ? null : budgetTokensForLevel(level, undefined, native);
    if (
      visibleCap !== undefined &&
      headroom !== null &&
      native?.outputLimit !== undefined &&
      native.outputLimit > 0
    ) {
      body.max_tokens = Math.min(visibleCap + headroom, native.outputLimit);
    }
    const maxTokens = typeof body.max_tokens === 'number' ? body.max_tokens : undefined;
    if (mode === 'adaptive') {
      body.thinking = { type: 'adaptive' };
      body.output_config = {
        ...((body.output_config as Record<string, unknown>) ?? {}),
        effort: level,
      };
    } else if (mode === 'effort_and_budget') {
      const budget = budgetTokensForLevel(level, maxTokens, native);
      if (budget !== null) {
        body.thinking = { type: 'enabled', budget_tokens: budget };
        body.output_config = {
          ...((body.output_config as Record<string, unknown>) ?? {}),
          effort: level,
        };
      }
    } else if (mode === 'budget_tokens') {
      const budget = budgetTokensForLevel(level, maxTokens, native);
      if (budget !== null) {
        body.thinking = { type: 'enabled', budget_tokens: budget };
      }
    } else if (mode === 'unknown') {
      // No catalogue row and no native profile: emit the effort steering
      // alone and let the model's own default decide the thinking mode.
      body.output_config = {
        ...((body.output_config as Record<string, unknown>) ?? {}),
        effort: level,
      };
    }
    // mode === 'none': the model has no thinking — emit nothing.
  }
  // ADR-0328 — `stop_sequences` is a real Anthropic field; the table used to
  // drop the knob even though the wire accepts it.
  if (knobs.stopSequences !== undefined && knobs.stopSequences.length > 0) {
    body.stop_sequences = [...knobs.stopSequences];
  }
  return body;
}

/**
 * OpenAI: full subset. `reasoning_effort` is set as a top-level
 * OpenAI-shaped field; OpenAI o-series honours it, non-o-series silently
 * drops.
 *
 * ADR-0259 — also emits the example/model-64 wire fields: `verbosity`,
 * `service_tier`, `parallel_tool_calls`, and `response_format`. Each is
 * forwarded only when set; the provider ignores fields its model does not
 * implement.
 */
export function emitOpenAIKnobs(
  body: Record<string, unknown>,
  knobs: KnobSubset | undefined,
): Record<string, unknown> {
  if (knobs === undefined) return body;
  if (knobs.temperature !== undefined) body.temperature = knobs.temperature;
  if (knobs.maxTokens !== undefined) body.max_tokens = knobs.maxTokens;
  if (knobs.topP !== undefined) body.top_p = knobs.topP;
  if (knobs.frequencyPenalty !== undefined) body.frequency_penalty = knobs.frequencyPenalty;
  if (knobs.presencePenalty !== undefined) body.presence_penalty = knobs.presencePenalty;
  if (knobs.seed !== undefined) body.seed = knobs.seed;
  // ADR-0256 — see `emitAnthropicKnobs`; forward the model's own level.
  if (knobs.reasoningEffort !== undefined && knobs.reasoningEffort !== 'undefined') {
    body.reasoning_effort = knobs.reasoningEffort;
  }
  if (knobs.verbosity !== undefined && knobs.verbosity !== 'undefined') {
    body.verbosity = knobs.verbosity;
  }
  if (knobs.serviceTier !== undefined && knobs.serviceTier !== 'undefined') {
    body.service_tier = knobs.serviceTier;
  }
  if (knobs.parallelToolCalls !== undefined) body.parallel_tool_calls = knobs.parallelToolCalls;
  if (knobs.responseFormat !== undefined) {
    body.response_format =
      knobs.responseFormat.type === 'json_schema'
        ? {
            type: 'json_schema',
            json_schema: { name: 'output', schema: knobs.responseFormat.schema },
          }
        : { type: 'json_object' };
  }
  if (knobs.stopSequences !== undefined && knobs.stopSequences.length > 0) {
    body.stop = [...knobs.stopSequences];
  }
  return body;
}

/**
 * Google/Gemini: temperature / maxTokens / topP / seed under
 * `generationConfig`. `frequencyPenalty`, `presencePenalty`,
 * `reasoningEffort` silently dropped (Gemini has no equivalent).
 */
export function emitGeminiKnobs(
  body: Record<string, unknown>,
  knobs: KnobSubset | undefined,
): Record<string, unknown> {
  if (knobs === undefined) return body;
  const generationConfig: Record<string, unknown> = {
    ...((body.generationConfig as Record<string, unknown>) ?? {}),
  };
  if (knobs.temperature !== undefined) generationConfig.temperature = knobs.temperature;
  if (knobs.maxTokens !== undefined) generationConfig.maxOutputTokens = knobs.maxTokens;
  if (knobs.topP !== undefined) generationConfig.topP = knobs.topP;
  if (knobs.seed !== undefined) generationConfig.seed = knobs.seed;
  // ADR-0328 — the Gemini wire carries stop sequences and structured output.
  if (knobs.stopSequences !== undefined && knobs.stopSequences.length > 0) {
    generationConfig.stopSequences = [...knobs.stopSequences];
  }
  if (knobs.responseFormat !== undefined) {
    generationConfig.responseMimeType = 'application/json';
    if (knobs.responseFormat.type === 'json_schema') {
      generationConfig.responseSchema = knobs.responseFormat.schema;
    }
  }
  if (Object.keys(generationConfig).length > 0) {
    body.generationConfig = generationConfig;
  }
  return body;
}

/**
 * Ollama: temperature / maxTokens / topP / seed under `options`. No
 * frequency / presence penalty, no reasoning effort (Ollama handles
 * thinking via prompt templates, not a discrete field).
 */
export function emitOllamaKnobs(
  body: Record<string, unknown>,
  knobs: KnobSubset | undefined,
): Record<string, unknown> {
  if (knobs === undefined) return body;
  const options: Record<string, unknown> = {
    ...((body.options as Record<string, unknown>) ?? {}),
  };
  if (knobs.temperature !== undefined) options.temperature = knobs.temperature;
  if (knobs.maxTokens !== undefined) options.num_predict = knobs.maxTokens;
  if (knobs.topP !== undefined) options.top_p = knobs.topP;
  if (knobs.seed !== undefined) options.seed = knobs.seed;
  // ADR-0328 — the Ollama wire carries stop sequences (`options.stop`) and
  // structured output (top-level `format`).
  if (knobs.stopSequences !== undefined && knobs.stopSequences.length > 0) {
    options.stop = [...knobs.stopSequences];
  }
  if (Object.keys(options).length > 0) {
    body.options = options;
  }
  if (knobs.responseFormat !== undefined) {
    body.format =
      knobs.responseFormat.type === 'json_schema' ? knobs.responseFormat.schema : 'json';
  }
  return body;
}

/**
 * OpenCode: temperature / maxTokens / topP, reasoning effort and structured
 * JSON. `frequencyPenalty`, `presencePenalty` and `seed` are silently dropped.
 * The chat dialect accepts the OpenAI-compatible reasoning and response-format
 * fields; the caller normalises them against the selected model's catalogue
 * capabilities first.
 */
export function emitOpenCodeKnobs(
  body: Record<string, unknown>,
  knobs: KnobSubset | undefined,
): Record<string, unknown> {
  if (knobs === undefined) return body;
  if (knobs.temperature !== undefined) body.temperature = knobs.temperature;
  if (knobs.maxTokens !== undefined) body.max_tokens = knobs.maxTokens;
  if (knobs.topP !== undefined) body.top_p = knobs.topP;
  if (knobs.reasoningEffort !== undefined && knobs.reasoningEffort !== 'undefined') {
    body.reasoning_effort = knobs.reasoningEffort;
  }
  if (knobs.responseFormat !== undefined) {
    body.response_format =
      knobs.responseFormat.type === 'json_schema'
        ? {
            type: 'json_schema',
            json_schema: { name: 'output', schema: knobs.responseFormat.schema },
          }
        : { type: 'json_object' };
  }
  return body;
}

// Re-export ModelKnobs through this module so adapters can declare a single
// import for everything knob-shaped.
export type { ModelKnobs };
