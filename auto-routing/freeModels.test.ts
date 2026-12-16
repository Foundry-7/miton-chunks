import { describe, it, expect } from 'vitest';
import type { ModelProfile } from './shared-types';
import {
  encodeFreeGatewayExhausted,
  isFreeRouterUnavailableError,
  parseFreeGatewayExhausted,
  pickFreeSiblingModelId,
  pickPreferredFreeModelId,
  rankFreeModelsByScore,
  stripFreeModelNamespace,
} from './freeModels';

describe('freeModelFallback', () => {
  it('strips provider namespaces', () => {
    expect(stripFreeModelNamespace('example/model-7')).toBe('model-7');
    expect(stripFreeModelNamespace('example/model-8')).toBe('model-8');
  });

  it('ranks free models by Pathfinder score rather than a favourites list', () => {
    const ranked = rankFreeModelsByScore([
      'example/model-8',
      'example/model-9',
      'north-mini-code-free',
    ]);
    expect(ranked).toHaveLength(3);
    expect(new Set(ranked)).toEqual(
      new Set(['model-8', 'model-9', 'north-mini-code-free']),
    );
    expect(pickPreferredFreeModelId(ranked)).toBe(ranked[0]);
  });

  it('uses published pricing for Economy and Cheapest when a sibling has unknown rates', () => {
    const profile = (model: string, pricingKnown: boolean, quality: number): ModelProfile =>
      ({
        provider: 'opencode-zen',
        model,
        displayName: model,
        providerType: 'opencode_zen',
        releaseDate: '',
        contextWindow: 8_000,
        maxOutput: 2_000,
        capabilities: {
          contextWindow: 8_000,
          maxOutput: 2_000,
          supportsTools: true,
          supportsImages: false,
          supportsThinking: false,
          supportsPromptCache: false,
          supportsJsonMode: false,
        },
        cost: {
          costPerMillionInput: 0,
          costPerMillionOutput: 0,
          costPerMillionCacheRead: 0,
          costPerMillionCacheWrite: 0,
        },
        strengths: [],
        summary: '',
        qualityScores: {
          code: quality,
          reasoning: quality,
          speed: quality,
          instructionFollowing: quality,
        },
        qualitySources: {
          code: { userDelta: 0 },
          reasoning: { userDelta: 0 },
          speed: { userDelta: 0 },
          instructionFollowing: { userDelta: 0 },
        },
        telemetry: {
          avgLatencyMs: 0,
          avgTokensPerSecond: 0,
          calls: 0,
          errors: 0,
          stalls: 0,
          lastUpdated: '',
        },
        isLocal: false,
        isAvailable: true,
        freeTier: false,
        pricingKnown,
        lastUpdated: '',
      }) as ModelProfile;
    const resolved = new Map([
      ['unknown', profile('unknown', false, 10)],
      ['priced', profile('priced', true, 1)],
    ]);
    const resolver = (model: string) => resolved.get(model);

    for (const routingProfile of [0, 1] as const) {
      expect(
        rankFreeModelsByScore(
          ['unknown', 'priced'],
          'code_generation',
          undefined,
          undefined,
          resolver,
          routingProfile,
        ),
      ).toEqual(['priced']);
    }
  });

  it('excludes provider-managed free routers while retaining concrete siblings', () => {
    const ranked = rankFreeModelsByScore([
      'openrouter/auto',
      'openrouter/free',
      'example/model-8',
    ]);
    expect(ranked).toEqual(['model-8']);
    expect(pickPreferredFreeModelId(['openrouter/auto', 'openrouter/free'])).toBeNull();
  });

  it('uses opaque catalogue descriptions to exclude free routers', () => {
    const opaqueRouter = {
      provider: 'standardcompute',
      model: 'standardcompute',
      displayName: 'Standard Compute',
      summary: 'Flat-rate smart-routing gateway across a catalogue.',
    } as ModelProfile;
    const ranked = rankFreeModelsByScore(
      ['standardcompute', 'example/model-8'],
      'code_generation',
      undefined,
      undefined,
      (modelId) => (modelId === 'standardcompute' ? opaqueRouter : undefined),
    );
    expect(ranked).toEqual(['model-8']);
  });

  it('walks siblings excluding every tried model', () => {
    const registry = ['example/model-8', 'north-mini-code-free', 'example/model-9'];
    const first = pickPreferredFreeModelId(registry);
    expect(first).toBeTruthy();
    const second = pickFreeSiblingModelId([first!], registry);
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    const third = pickFreeSiblingModelId([first!, second!], registry);
    expect(third).toBeTruthy();
    expect(third).not.toBe(first);
    expect(third).not.toBe(second);
    expect(pickFreeSiblingModelId([first!, second!, third!], registry)).toBeNull();
  });

  it('detects Router.Unavailable free-gateway errors', () => {
    expect(
      isFreeRouterUnavailableError({
        message:
          'Provider returned HTTP 500: {"type":"Router.Unavailable","modelID":"example/model-8"}',
      }),
    ).toBe(true);
    expect(isFreeRouterUnavailableError({ message: 'invalid request', status: 400 })).toBe(false);
  });

  it('excludes unreachable models when a reachability predicate is supplied', () => {
    const registry = ['example/model-8', 'north-mini-code-free', 'example/model-9'];
    const live = new Set(['model-8', 'model-9']);
    const ranked = rankFreeModelsByScore(registry, 'code_generation', undefined, (profile) =>
      live.has(profile.model),
    );
    expect(ranked).toHaveLength(2);
    expect(ranked).not.toContain('north-mini-code-free');
  });

  it('sibling walk skips unreachable models before excluding tried ones', () => {
    const registry = ['example/model-8', 'north-mini-code-free', 'example/model-9'];
    const live = new Set(['model-8', 'model-9']);
    const reachable = (profile: { model: string }): boolean => live.has(profile.model);
    expect(
      pickFreeSiblingModelId(
        ['example/model-8'],
        registry,
        'code_generation',
        undefined,
        reachable,
      ),
    ).toBe('model-9');
  });

  it('round-trips the exhaustion card payload', () => {
    const encoded = encodeFreeGatewayExhausted({
      tried: ['example/model-8', 'example/model-9'],
      rawError: 'Provider returned HTTP 500: {"type":"Router.Unavailable"}',
    });
    expect(parseFreeGatewayExhausted(encoded)).toEqual({
      tried: ['example/model-8', 'example/model-9'],
      rawError: 'Provider returned HTTP 500: {"type":"Router.Unavailable"}',
    });
    expect(parseFreeGatewayExhausted('Error: Provider returned HTTP 500')).toBeNull();
  });
});
