import { describe, expect, it } from 'vitest';
import { isRouterModel } from './routerModels';

describe('isRouterModel', () => {
  it('recognises provider router aliases without excluding ordinary OpenRouter models', () => {
    expect(
      isRouterModel({
        provider: 'openrouter',
        model: 'openrouter/auto',
        displayName: 'Auto Router',
      }),
    ).toBe(true);
    expect(
      isRouterModel({
        provider: 'openrouter',
        model: 'openrouter/free',
        displayName: 'Free Models Router',
      }),
    ).toBe(true);
    expect(
      isRouterModel({
        provider: 'openrouter',
        model: 'anthropic/example/model-1',
        displayName: 'Claude Sonnet 4',
      }),
    ).toBe(false);
  });

  it('recognises catalogue router aliases across providers', () => {
    const routerAliases = [
      ['openrouter', 'openrouter/pareto-code', 'Pareto Code Router'],
      ['kilo', 'kilo-auto/frontier', 'Kilo Auto Frontier'],
      ['nano-gpt', 'nanogpt/coding-router:low', 'Coding Router Low'],
      ['azure-cognitive-services', 'model-router', 'Model Router'],
    ] as const;

    for (const [provider, model, displayName] of routerAliases) {
      expect(isRouterModel({ provider, model, displayName })).toBe(true);
    }
  });

  it('recognises router descriptions when the model id is opaque', () => {
    expect(
      isRouterModel({
        provider: 'standardcompute',
        model: 'standardcompute',
        displayName: 'Standard Compute',
        summary: 'Flat-rate smart-routing gateway across a curated catalog.',
      }),
    ).toBe(true);
    expect(
      isRouterModel({
        provider: 'openrouter',
        model: 'openai/example/model-20',
        displayName: 'GPT 5 Nano',
        summary: 'Tiny lane for routing, extraction, and bulk jobs.',
      }),
    ).toBe(false);
    expect(
      isRouterModel({
        provider: 'custom',
        model: 'gateway-llama',
        displayName: 'Gateway Llama',
        summary: 'Concrete model exposed through a gateway for coding tasks.',
      }),
    ).toBe(false);
    expect(
      isRouterModel({
        provider: 'regolo-ai',
        model: 'brick-complexity-pro',
        displayName: 'Brick Complexity Pro',
        summary: 'Complexity classifier that powers a semantic router.',
      }),
    ).toBe(false);
    expect(
      isRouterModel({
        provider: 'regolo-ai',
        model: 'brick-v1-beta',
        displayName: 'Brick v1 Beta',
        summary: 'Semantic router that directs each request to the most suitable model.',
      }),
    ).toBe(true);
  });

  it('honours an explicit catalogue or user flag', () => {
    expect(isRouterModel({ provider: 'custom', model: 'opaque', isRouterModel: true })).toBe(true);
    expect(
      isRouterModel({ provider: 'openrouter', model: 'openrouter/auto', isRouterModel: false }),
    ).toBe(true);
  });
});
