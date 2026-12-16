import { describe, it, expect } from 'vitest';
import {
  applyToggleOnlyThinking,
  emitAnthropicKnobs,
  emitOpenAIKnobs,
  emitGeminiKnobs,
  emitOllamaKnobs,
  normaliseReasoningEffortForModel,
  validateKnobs,
} from './knobs';
import type { ModelReasoningOption, ModelReasoningPolicy, ProviderModel } from './shared-types';

const effort = (values: readonly string[]): ModelReasoningOption =>
  ({ type: 'effort', values }) as unknown as ModelReasoningOption;
const budget = (min?: number, max?: number): ModelReasoningOption => ({
  type: 'budget_tokens',
  ...(min !== undefined ? { min } : {}),
  ...(max !== undefined ? { max } : {}),
});

describe('emitAnthropicKnobs — ADR-0259 thinking wire shapes', () => {
  it('emits adaptive thinking + output_config.effort for effort-only models', () => {
    const body: Record<string, unknown> = { max_tokens: 8192 };
    emitAnthropicKnobs(
      body,
      { reasoningEffort: 'high' },
      { reasoningOptions: [effort(['low', 'high'])] },
    );
    expect(body.thinking).toEqual({ type: 'adaptive' });
    expect(body.output_config).toEqual({ effort: 'high' });
  });

  it('emits extended thinking with a mapped budget for budget-only models', () => {
    const body: Record<string, unknown> = { max_tokens: 16384 };
    emitAnthropicKnobs(body, { reasoningEffort: 'medium' }, { reasoningOptions: [budget(1024)] });
    expect(body.thinking).toEqual({ type: 'enabled', budget_tokens: 8192 });
    expect(body.output_config).toBeUndefined();
  });

  it('emits both effort and budget for models advertising both (Opus 4.5 shape)', () => {
    const body: Record<string, unknown> = { max_tokens: 20000 };
    emitAnthropicKnobs(
      body,
      { reasoningEffort: 'high' },
      { reasoningOptions: [effort(['low', 'high']), budget(1024)] },
    );
    expect(body.thinking).toEqual({ type: 'enabled', budget_tokens: 16384 });
    expect(body.output_config).toEqual({ effort: 'high' });
  });

  it('adds the thinking budget on top of the visible cap within the model limit (ADR-0391)', () => {
    const body: Record<string, unknown> = { max_tokens: 4096 };
    emitAnthropicKnobs(
      body,
      { reasoningEffort: 'high' },
      { reasoningOptions: [budget(1024)], outputLimit: 64_000 },
    );
    expect(body.thinking).toEqual({ type: 'enabled', budget_tokens: 16384 });
    expect(body.max_tokens).toBe(4096 + 16384);

    const bounded: Record<string, unknown> = { max_tokens: 30_000 };
    emitAnthropicKnobs(
      bounded,
      { reasoningEffort: 'high' },
      { reasoningOptions: [effort(['low', 'high'])], outputLimit: 32_000 },
    );
    expect(bounded.max_tokens).toBe(32_000);
  });

  it('clamps the budget below max_tokens and bails when no room remains', () => {
    const tight: Record<string, unknown> = { max_tokens: 1024 };
    emitAnthropicKnobs(tight, { reasoningEffort: 'max' }, { reasoningOptions: [budget(1024)] });
    expect(tight.thinking).toBeUndefined();

    const roomy: Record<string, unknown> = { max_tokens: 4096 };
    emitAnthropicKnobs(roomy, { reasoningEffort: 'max' }, { reasoningOptions: [budget(1024)] });
    expect(roomy.thinking).toEqual({ type: 'enabled', budget_tokens: 4095 });
  });

  it('emits only output_config.effort when neither catalogue nor native facts exist', () => {
    const body: Record<string, unknown> = { max_tokens: 8192 };
    emitAnthropicKnobs(body, { reasoningEffort: 'medium' });
    expect(body.output_config).toEqual({ effort: 'medium' });
    expect(body.thinking).toBeUndefined();
  });

  it('maps the legacy native effort label to adaptive thinking', () => {
    const body: Record<string, unknown> = { max_tokens: 8192 };
    emitAnthropicKnobs(body, { reasoningEffort: 'low' }, { thinkingMode: 'effort' });
    expect(body.thinking).toEqual({ type: 'adaptive' });
    expect(body.output_config).toEqual({ effort: 'low' });
  });

  it('emits nothing for thinking-less models', () => {
    const body: Record<string, unknown> = { max_tokens: 8192 };
    emitAnthropicKnobs(body, { reasoningEffort: 'high' }, { thinkingMode: 'none' });
    expect(body.thinking).toBeUndefined();
    expect(body.output_config).toBeUndefined();
  });

  it('omits the thinking block for the undefined sentinel', () => {
    const body: Record<string, unknown> = { max_tokens: 8192 };
    emitAnthropicKnobs(
      body,
      { reasoningEffort: 'undefined' },
      { reasoningOptions: [effort(['low'])] },
    );
    expect(body.thinking).toBeUndefined();
    expect(body.output_config).toBeUndefined();
  });

  it('still emits the plain sampling knobs', () => {
    const body: Record<string, unknown> = {};
    emitAnthropicKnobs(body, { temperature: 0.2, maxTokens: 1000, topP: 0.9 });
    expect(body.temperature).toBe(0.2);
    expect(body.max_tokens).toBe(1000);
    expect(body.top_p).toBe(0.9);
  });
});

describe('emitOpenAIKnobs / emitGeminiKnobs / emitOllamaKnobs — regression guards', () => {
  it('OpenAI forwards reasoning_effort verbatim', () => {
    const body: Record<string, unknown> = {};
    emitOpenAIKnobs(body, { reasoningEffort: 'high' });
    expect(body.reasoning_effort).toBe('high');
  });

  it('Gemini keeps dropping reasoningEffort into generationConfig', () => {
    const body: Record<string, unknown> = {};
    emitGeminiKnobs(body, { temperature: 0.5, reasoningEffort: 'high' });
    expect(body.generationConfig).toEqual({ temperature: 0.5 });
  });

  it('Ollama maps maxTokens to num_predict', () => {
    const body: Record<string, unknown> = {};
    emitOllamaKnobs(body, { maxTokens: 2048 });
    expect(body.options).toEqual({ num_predict: 2048 });
  });
});

describe('emitOpenAIKnobs — ADR-0259 example/model-64 wire fields', () => {
  it('emits verbosity, service_tier and parallel_tool_calls when set', () => {
    const body: Record<string, unknown> = {};
    emitOpenAIKnobs(body, {
      verbosity: 'low',
      serviceTier: 'flex',
      parallelToolCalls: false,
    });
    expect(body.verbosity).toBe('low');
    expect(body.service_tier).toBe('flex');
    expect(body.parallel_tool_calls).toBe(false);
  });

  it('omits the example/model-64 fields when unset', () => {
    const body: Record<string, unknown> = {};
    emitOpenAIKnobs(body, { temperature: 0.5 });
    expect(body.verbosity).toBeUndefined();
    expect(body.service_tier).toBeUndefined();
    expect(body.parallel_tool_calls).toBeUndefined();
    expect(body.response_format).toBeUndefined();
  });

  it('emits json_object response_format', () => {
    const body: Record<string, unknown> = {};
    emitOpenAIKnobs(body, { responseFormat: { type: 'json_object' } });
    expect(body.response_format).toEqual({ type: 'json_object' });
  });

  it('wraps json_schema response_format in the OpenAI envelope', () => {
    const body: Record<string, unknown> = {};
    const schema = { type: 'object', properties: { a: { type: 'string' } } };
    emitOpenAIKnobs(body, { responseFormat: { type: 'json_schema', schema } });
    expect(body.response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: 'output', schema },
    });
  });

  it('emits stop sequences as the OpenAI stop array', () => {
    const body: Record<string, unknown> = {};
    emitOpenAIKnobs(body, { stopSequences: ['END', 'STOP'] });
    expect(body.stop).toEqual(['END', 'STOP']);
  });
});

describe('ADR-0328 — wire-complete extensions to the settled emitter table', () => {
  it('Anthropic compiles stop_sequences', () => {
    const body: Record<string, unknown> = {};
    emitAnthropicKnobs(body, { stopSequences: ['END'] });
    expect(body.stop_sequences).toEqual(['END']);
    // An empty list means "no stops" and stays off the wire.
    emitAnthropicKnobs(body, { stopSequences: [] });
    expect(body.stop_sequences).toEqual(['END']);
  });

  it('Gemini compiles stopSequences and structured output', () => {
    const body: Record<string, unknown> = {};
    emitGeminiKnobs(body, { stopSequences: ['END'], responseFormat: { type: 'json_object' } });
    expect(body.generationConfig).toEqual({
      stopSequences: ['END'],
      responseMimeType: 'application/json',
    });
    const schema = { type: 'object' };
    const withSchema: Record<string, unknown> = {};
    emitGeminiKnobs(withSchema, {
      responseFormat: { type: 'json_schema', schema },
    });
    expect(withSchema.generationConfig).toEqual({
      responseMimeType: 'application/json',
      responseSchema: schema,
    });
  });

  it('Ollama compiles options.stop and the top-level format field', () => {
    const body: Record<string, unknown> = {};
    emitOllamaKnobs(body, { stopSequences: ['END'], responseFormat: { type: 'json_object' } });
    expect(body.options).toEqual({ stop: ['END'] });
    expect(body.format).toBe('json');
    const schema = { type: 'object' };
    const withSchema: Record<string, unknown> = {};
    emitOllamaKnobs(withSchema, { responseFormat: { type: 'json_schema', schema } });
    expect(withSchema.format).toEqual(schema);
  });
});

describe('open effort vocabulary (ADR-0330, register C7)', () => {
  it('validateKnobs admits any well-formed level and the sentinel', () => {
    expect(validateKnobs({ reasoningEffort: 'ultra' })).toEqual({ reasoningEffort: 'ultra' });
    expect(validateKnobs({ reasoningEffort: 'undefined' })).toEqual({
      reasoningEffort: 'undefined',
    });
    expect(() => validateKnobs({ reasoningEffort: 'not a level!' })).toThrow(
      /well-formed level name/,
    );
    expect(() => validateKnobs({ reasoningEffort: '' })).toThrow(/well-formed level name/);
  });

  const facts = (
    reasoningOptions: readonly ModelReasoningOption[] | undefined,
    reasoningPolicy?: ModelReasoningPolicy,
  ): Pick<ProviderModel, 'reasoningOptions' | 'reasoningPolicy'> => ({
    ...(reasoningOptions === undefined ? {} : { reasoningOptions }),
    reasoningPolicy: reasoningPolicy ?? null,
  });

  it('passes a level the model advertises through untouched', () => {
    const model = facts([effort(['low', 'ultra', 'max'])]);
    expect(normaliseReasoningEffortForModel('ultra', model)).toBe('ultra');
  });

  it('distinguishes published-empty controls from absent metadata', () => {
    expect(normaliseReasoningEffortForModel('high', facts([]))).toBeUndefined();
    expect(normaliseReasoningEffortForModel('high', facts(undefined))).toBe('high');
  });

  it('keeps the strongest-supported-level downshift for canonical levels', () => {
    const model = facts([effort(['low', 'medium'])]);
    expect(normaliseReasoningEffortForModel('high', model)).toBe('medium');
    expect(normaliseReasoningEffortForModel('minimal', model)).toBeUndefined();
  });

  it('falls back to the advertised default when a non-canonical level is off the target ladder', () => {
    const withDefault = facts([effort(['low', 'high'])], {
      mandatory: false,
      supportedEfforts: ['low', 'high'],
      defaultEffort: 'high',
    });
    expect(normaliseReasoningEffortForModel('ultra', withDefault)).toBe('high');
    const withoutDefault = facts([effort(['low', 'high'])], {
      mandatory: false,
      supportedEfforts: ['low', 'high'],
    });
    expect(normaliseReasoningEffortForModel('ultra', withoutDefault)).toBeUndefined();
  });

  it('prices a non-canonical level through the nearest canonical neighbour', () => {
    // 'ultra' sits between 'high' and 'max' on the ladder; the tie resolves
    // to the stronger level, so the Anthropic budget table prices it as 'max'.
    const body: Record<string, unknown> = { max_tokens: 64000 };
    emitAnthropicKnobs(
      body,
      { reasoningEffort: 'ultra' },
      { reasoningOptions: [effort(['low', 'high', 'ultra', 'max']), budget()] },
    );
    expect((body.thinking as Record<string, unknown>).budget_tokens).toBe(32768);
  });

  it('falls back to the default budget when no canonical anchor exists', () => {
    const body: Record<string, unknown> = {};
    emitAnthropicKnobs(
      body,
      { reasoningEffort: 'ultra' },
      { reasoningOptions: [effort(['ultra']), budget()] },
    );
    expect((body.thinking as Record<string, unknown>).budget_tokens).toBe(8192);
  });
});

describe('applyToggleOnlyThinking (ADR-0330, register C6)', () => {
  const toggleOnly: readonly ModelReasoningOption[] = [{ type: 'toggle' }];

  it('translates the effort dial to enable_thinking and drops reasoning_effort', () => {
    const body: Record<string, unknown> = { reasoning_effort: 'high' };
    applyToggleOnlyThinking(body, { reasoningEffort: 'high' }, toggleOnly);
    expect(body).toEqual({ enable_thinking: true });

    const off: Record<string, unknown> = { reasoning_effort: 'none' };
    applyToggleOnlyThinking(off, { reasoningEffort: 'none' }, toggleOnly);
    expect(off).toEqual({ enable_thinking: false });
  });

  it('never resurrects reasoning_effort after a second emission pass', () => {
    const body: Record<string, unknown> = { enable_thinking: true };
    applyToggleOnlyThinking(body, { reasoningEffort: 'high' }, toggleOnly);
    expect(body.reasoning_effort).toBeUndefined();
  });

  it('leaves models with a richer ladder alone', () => {
    const body: Record<string, unknown> = { reasoning_effort: 'high' };
    applyToggleOnlyThinking(body, { reasoningEffort: 'high' }, [
      { type: 'toggle' },
      { type: 'effort', values: ['low', 'high'] },
    ]);
    expect(body).toEqual({ reasoning_effort: 'high' });
  });

  it('does nothing when the user set no effort knob', () => {
    const body: Record<string, unknown> = {};
    applyToggleOnlyThinking(body, undefined, toggleOnly);
    applyToggleOnlyThinking(body, {}, toggleOnly);
    expect(body).toEqual({});
  });
});
