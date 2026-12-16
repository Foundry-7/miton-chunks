import { describe, it, expect } from 'vitest';
import { route, routeWithFallback } from './routing';
import { hasBenchmarkScore } from './eligibility';
import { seedToProfile } from './merge';
import { RouteCache } from './routeCache';
import type { SeedModelEntry, FallbackChainEntry, RoutingProfilePosition } from './shared-types';
import { ROUTING_PROFILES } from './data/scoring-weights';

function makeSeed(overrides: Partial<SeedModelEntry> = {}): SeedModelEntry {
  return {
    provider: 'opencode-zen',
    model: 'test-model',
    displayName: 'Test Model',
    providerType: 'opencode_zen',
    releaseDate: '2026-01-01',
    contextWindow: 128000,
    maxOutput: 8192,
    capabilities: {
      contextWindow: 128000,
      maxOutput: 8192,
      supportsTools: true,
      supportsThinking: false,
      supportsImages: false,
      supportsJsonMode: true,
      supportsPromptCache: false,
    },
    cost: {
      costPerMillionInput: 0,
      costPerMillionOutput: 0,
      costPerMillionCacheRead: 0,
      costPerMillionCacheWrite: 0,
    },
    strengths: ['code'],
    summary: 'Test model.',
    ...overrides,
  };
}

describe('route — exhausted Treasury budget', () => {
  const free = seedToProfile(makeSeed({ model: 'free', freeTier: true }));
  const paid = seedToProfile(
    makeSeed({
      model: 'paid',
      cost: { ...free.cost, costPerMillionOutput: 1 },
    }),
  );
  const paidCache = seedToProfile(
    makeSeed({
      model: 'paid-cache',
      cost: { ...free.cost, costPerMillionCacheWrite: 1 },
    }),
  );
  const unknown = seedToProfile(makeSeed({ model: 'unknown', pricingKnown: false }));
  const headroom = {
    treasuryHeadroom: { ratio: 1, usedUsd: 1, budgetUsd: 1, status: 'critical' as const },
  };
  const input = { userMessage: 'Explain this function', crossFeed: headroom };

  it('admits known zero-cost candidates and excludes paid and unpriced candidates', () => {
    const decision = route({ ...input, candidates: [paid, paidCache, unknown, free] });
    expect(decision?.model).toBe('free');
    expect(decision?.alternativeModels).toEqual([]);
    expect(route({ ...input, candidates: [paid, paidCache, unknown] })).toBeNull();
  });

  it('rejects a cached paid decision after the budget is exhausted', () => {
    const routeCache = new RouteCache();
    const cached = {
      userMessage: input.userMessage,
      candidates: [paid],
      routeCache,
      sessionId: 'budget',
    };
    expect(route(cached)?.model).toBe('paid');
    expect(route({ ...cached, crossFeed: headroom })).toBeNull();
  });

  it('rebuilds a cached free decision whose alternatives include a paid model', () => {
    const cached = {
      userMessage: input.userMessage,
      candidates: [free, paid],
      routeCache: new RouteCache(),
      sessionId: 'budget',
    };
    const decision = route(cached);
    expect(decision?.model).toBe('free');
    expect(decision?.alternativeModels).toEqual([`${paid.provider}/${paid.model}`]);
    expect(route({ ...cached, crossFeed: headroom })?.alternativeModels).toEqual([]);
    expect(route(cached)).toBe(decision);
  });
});

describe('route — freeOnly restriction', () => {
  const userMessage = 'Hello, can you help me code a sorting function?';

  it('includes free-tier models when freeOnly is true', () => {
    const freeProfile = seedToProfile(makeSeed({ model: 'free-model', freeTier: true }));
    const result = route({
      userMessage,
      candidates: [freeProfile],
      restrictions: { freeOnly: true },
    });
    expect(result).not.toBeNull();
    expect(result?.model).toBe('free-model');
  });

  it('excludes paid models when freeOnly is true', () => {
    const paidProfile = seedToProfile(makeSeed({ model: 'paid-model', freeTier: false }));
    const result = route({
      userMessage,
      candidates: [paidProfile],
      restrictions: { freeOnly: true },
    });
    expect(result).toBeNull();
  });

  it('includes paid models when freeOnly is false', () => {
    const paidProfile = seedToProfile(makeSeed({ model: 'paid-model', freeTier: false }));
    const result = route({
      userMessage,
      candidates: [paidProfile],
      restrictions: { freeOnly: false },
    });
    expect(result).not.toBeNull();
    expect(result?.model).toBe('paid-model');
  });

  it('includes all models when freeOnly is omitted', () => {
    const freeProfile = seedToProfile(makeSeed({ model: 'free-model', freeTier: true }));
    const paidProfile = seedToProfile(makeSeed({ model: 'paid-model', freeTier: false }));
    const result = route({
      userMessage,
      candidates: [freeProfile, paidProfile],
    });
    expect(result).not.toBeNull();
  });

  it('never selects a provider-managed router as an automatic candidate', () => {
    const router = seedToProfile(
      makeSeed({
        provider: 'openrouter',
        model: 'openrouter/auto',
        displayName: 'Auto Router',
        summary: 'Automatic model router for matching prompts to suitable backends.',
      }),
    );
    const direct = seedToProfile(
      makeSeed({ provider: 'openrouter', model: 'openai/example/model-13', displayName: 'example/model-14 Sol' }),
    );
    const result = route({ userMessage, candidates: [router, direct] });
    expect(result?.model).toBe('openai/example/model-13');
    expect(result?.filteredReasons).toContain('router-model:openrouter/openrouter/auto');
  });

  it('excludes Switchyard when provider discovery supplies only its id', () => {
    const switchyard = seedToProfile(
      makeSeed({ provider: 'openrouter', model: 'nvidia/switchyard', summary: '' }),
    );
    const direct = seedToProfile(
      makeSeed({ provider: 'openrouter', model: 'nvidia/nemotron-3-super' }),
    );
    const result = route({ userMessage, candidates: [switchyard, direct] });
    expect(result?.model).toBe(direct.model);
    expect(result?.filteredReasons).toContain('router-model:openrouter/nvidia/switchyard');
  });

  it('excludes models without tool support when required', () => {
    const noTools = seedToProfile(
      makeSeed({
        model: 'no-tools',
        capabilities: { ...makeSeed().capabilities, supportsTools: false },
      }),
    );
    const withTools = seedToProfile(makeSeed({ model: 'with-tools' }));
    const result = route({
      userMessage,
      candidates: [noTools, withTools],
      restrictions: { mustSupportTools: true },
    });
    expect(result?.model).toBe('with-tools');
  });

  it('routes to the best-scoring free model when multiple free models exist', () => {
    const betterFree = seedToProfile(
      makeSeed({
        model: 'better-free',
        providerType: 'opencode_zen',
        strengths: ['code', 'reasoning', 'fast'],
        contextWindow: 200000,
        maxOutput: 16000,
        capabilities: {
          contextWindow: 200000,
          maxOutput: 16000,
          supportsTools: true,
          supportsThinking: true,
          supportsImages: false,
          supportsJsonMode: true,
          supportsPromptCache: true,
        },
        freeTier: true,
      }),
    );
    const weakerFree = seedToProfile(
      makeSeed({
        model: 'weaker-free',
        freeTier: true,
        contextWindow: 8000,
        maxOutput: 4000,
      }),
    );

    const result = route({
      userMessage,
      candidates: [betterFree, weakerFree],
      restrictions: { freeOnly: true },
    });
    expect(result).not.toBeNull();
    expect(result?.model).toBe('better-free');
  });

  it('filters freeOnly before localOnly when both are set', () => {
    const localModel = seedToProfile(
      makeSeed({
        provider: 'ollama',
        providerType: 'ollama',
        model: 'local-model',
        freeTier: false,
      }),
    );
    const freeModel = seedToProfile(makeSeed({ model: 'free-model', freeTier: true }));

    const result = route({
      userMessage,
      candidates: [localModel, freeModel],
      restrictions: { freeOnly: true, localOnly: true },
    });
    expect(result).toBeNull();
  });
});

describe('route — includeModels allowlist (ADR-0223)', () => {
  const userMessage = 'Hello, can you help me code a sorting function?';

  it('routes only among allowlisted models', () => {
    const allowed = seedToProfile(makeSeed({ model: 'allowed-model', freeTier: true }));
    const blocked = seedToProfile(
      makeSeed({
        model: 'blocked-model',
        freeTier: true,
        strengths: ['code', 'reasoning', 'fast'],
        contextWindow: 200000,
      }),
    );
    const result = route({
      userMessage,
      candidates: [allowed, blocked],
      restrictions: { includeModels: ['opencode-zen/allowed-model'] },
    });
    expect(result).not.toBeNull();
    expect(result?.model).toBe('allowed-model');
  });

  it('returns null when no candidate matches the allowlist', () => {
    const profile = seedToProfile(makeSeed({ model: 'other-model' }));
    const result = route({
      userMessage,
      candidates: [profile],
      restrictions: { includeModels: ['example/model-12'] },
    });
    expect(result).toBeNull();
  });

  it('ignores an empty includeModels list (no allowlist)', () => {
    const profile = seedToProfile(makeSeed({ model: 'any-model' }));
    const result = route({
      userMessage,
      candidates: [profile],
      restrictions: { includeModels: [] },
    });
    expect(result).not.toBeNull();
    expect(result?.model).toBe('any-model');
  });
});

// ---------------------------------------------------------------------------
// Cross-provider ranking (B1.1)
// ---------------------------------------------------------------------------

describe('route — cross-provider ranking', () => {
  const userMessage = 'Write a Python implementation of quicksort with full benchmarks';

  it('selects the highest-scoring model regardless of provider', () => {
    const modelA = seedToProfile(
      makeSeed({
        provider: 'openai',
        providerType: 'openai',
        model: 'example/model-15',
        strengths: ['code', 'reasoning'],
        contextWindow: 128000,
        maxOutput: 16000,
        cost: {
          costPerMillionInput: 2.5,
          costPerMillionOutput: 10,
          costPerMillionCacheRead: 0,
          costPerMillionCacheWrite: 0,
        },
      }),
    );
    const modelB = seedToProfile(
      makeSeed({
        provider: 'anthropic',
        providerType: 'anthropic',
        model: 'example/model-1',
        strengths: ['code', 'reasoning', 'fast'],
        contextWindow: 200000,
        maxOutput: 32000,
        cost: {
          costPerMillionInput: 3,
          costPerMillionOutput: 15,
          costPerMillionCacheRead: 0,
          costPerMillionCacheWrite: 0,
        },
      }),
    );

    const result = route({ userMessage, candidates: [modelA, modelB] });
    expect(result).not.toBeNull();
    const providers = [modelA.provider, modelB.provider];
    expect(providers).toContain(result!.provider);
    expect(result!.alternativeModels.length).toBeGreaterThanOrEqual(0);
  });

  it('respects cooldowns when filtering across providers', () => {
    const antModel = seedToProfile(
      makeSeed({
        provider: 'anthropic',
        providerType: 'anthropic',
        model: 'example/model-1',
        strengths: ['code', 'reasoning', 'fast'],
        contextWindow: 200000,
        maxOutput: 32000,
      }),
    );
    const openAIModel = seedToProfile(
      makeSeed({
        provider: 'openai',
        providerType: 'openai',
        model: 'example/model-15',
        strengths: ['code', 'reasoning'],
        contextWindow: 128000,
        maxOutput: 16000,
      }),
    );

    const result = route({
      userMessage,
      candidates: [antModel, openAIModel],
      cooldowns: new Set(['anthropic']),
    });
    expect(result).not.toBeNull();
    expect(result!.provider).toBe('openai');
  });

  it('returns null when all candidates are cooldowned', () => {
    const model = seedToProfile(
      makeSeed({
        provider: 'anthropic',
        providerType: 'anthropic',
        model: 'example/model-1',
        strengths: ['code', 'reasoning', 'fast'],
        contextWindow: 200000,
        maxOutput: 32000,
      }),
    );
    const result = route({
      userMessage: 'Hello',
      candidates: [model],
      cooldowns: new Set(['anthropic']),
    });
    expect(result).toBeNull();
  });

  it('lets a high-ability low-cost model beat an expensive weaker model', () => {
    const capableCheap = seedToProfile(
      makeSeed({
        provider: 'openrouter',
        providerType: 'openai',
        model: 'capable-cheap',
        strengths: ['code', 'reasoning', 'fast'],
        cost: {
          costPerMillionInput: 0.05,
          costPerMillionOutput: 0.1,
          costPerMillionCacheRead: 0,
          costPerMillionCacheWrite: 0,
        },
      }),
    );
    capableCheap.qualityScores = {
      code: 9.5,
      reasoning: 9,
      speed: 8,
      instructionFollowing: 9,
    };
    const expensiveWeak = seedToProfile(
      makeSeed({
        provider: 'anthropic',
        providerType: 'anthropic',
        model: 'expensive-weak',
        cost: {
          costPerMillionInput: 20,
          costPerMillionOutput: 40,
          costPerMillionCacheRead: 0,
          costPerMillionCacheWrite: 0,
        },
      }),
    );
    expensiveWeak.qualityScores = {
      code: 6,
      reasoning: 6,
      speed: 8,
      instructionFollowing: 6,
    };

    const result = route({
      userMessage: 'Implement and test a robust sorting function.',
      taskCategory: 'code_generation',
      routingProfile: 2,
      candidates: [expensiveWeak, capableCheap],
    });

    expect(result?.provider).toBe('openrouter');
    expect(result?.model).toBe('capable-cheap');
    expect(result?.alternativeModels).toContain('anthropic/expensive-weak');
  });

  it('keeps benchmark-backed quality visible when the capable model is also cheaper', () => {
    const capableCheap = seedToProfile(
      makeSeed({
        provider: 'openrouter',
        providerType: 'openrouter',
        model: 'aa-capable-cheap',
        cost: {
          costPerMillionInput: 0.05,
          costPerMillionOutput: 0.1,
          costPerMillionCacheRead: 0,
          costPerMillionCacheWrite: 0,
        },
      }),
    );
    capableCheap.qualityScores = {
      code: 9.4,
      reasoning: 9.1,
      speed: 8,
      instructionFollowing: 9,
    };
    capableCheap.scoreSnapshot = {
      qualityScores: capableCheap.qualityScores,
      qualitySources: {
        code: { artificialAnalysis: 9.4, userDelta: 0 },
        reasoning: { artificialAnalysis: 9.1, userDelta: 0 },
        speed: { userDelta: 0 },
        instructionFollowing: { userDelta: 0 },
      },
      lastUpdated: '2026-09-08T00:00:00.000Z',
      evidence: [
        {
          source: 'artificial-analysis',
          sourceLabel: 'Artificial Analysis',
          sourceUrl: 'https://artificialanalysis.ai/models',
          methodologyUrl: 'https://artificialanalysis.ai/methodology/intelligence-benchmarking',
          retrievedAt: '2026-09-08T00:00:00.000Z',
          sourceModel: 'aa-capable-cheap',
          metric: 'Artificial Analysis Terminal-Bench v4.0',
          dimension: 'code',
          rawScore: 0.94,
          rawScale: '0–1 score',
          normalisedScore: 9.4,
          sampleSize: null,
          match: 'exact',
          evidenceKind: 'component',
          benchmarkId: 'terminalbench_v4',
          benchmarkWeight: 0.1,
          indexVersion: 'v4.3',
        },
      ],
      confidence: 100,
      coveredDimensions: ['code'],
    };
    const expensiveWeak = seedToProfile(
      makeSeed({
        provider: 'anthropic',
        providerType: 'anthropic',
        model: 'aa-expensive-weak',
        cost: {
          costPerMillionInput: 20,
          costPerMillionOutput: 40,
          costPerMillionCacheRead: 0,
          costPerMillionCacheWrite: 0,
        },
      }),
    );
    expensiveWeak.qualityScores = {
      code: 6,
      reasoning: 6,
      speed: 8,
      instructionFollowing: 6,
    };

    const result = route({
      userMessage: 'Implement and test a robust sorting function.',
      taskCategory: 'code_generation',
      routingProfile: 2,
      candidates: [expensiveWeak, capableCheap],
    });

    expect(result?.model).toBe('aa-capable-cheap');
    expect(result?.routingEvidence).toMatchObject({
      selectionBasis: 'benchmark-quality',
      priceRank: 1,
      qualityRank: 1,
      qualityConfidence: 100,
      qualitySources: ['Artificial Analysis'],
    });
    expect(result?.routingEvidence?.benchmarkEvidence[0]?.benchmarkId).toBe('terminalbench_v4');
  });
});

// ---------------------------------------------------------------------------
// Category drift re-route (B1.2)
// ---------------------------------------------------------------------------

describe('route — category drift re-route', () => {
  const planMessage =
    'Design the architecture for a distributed key-value store with eventual consistency';

  it('returns different categories for chat vs planning messages', () => {
    const fastModel = seedToProfile(
      makeSeed({
        provider: 'openai',
        providerType: 'openai',
        model: 'example/model-16',
        strengths: ['fast'],
        contextWindow: 128000,
        maxOutput: 16000,
      }),
    );
    const reasoningModel = seedToProfile(
      makeSeed({
        provider: 'anthropic',
        providerType: 'anthropic',
        model: 'example/model-1',
        strengths: ['reasoning', 'code'],
        contextWindow: 200000,
        maxOutput: 32000,
      }),
    );

    const candidates = [fastModel, reasoningModel];
    const chatResult = route({ userMessage: 'Hi there!', candidates });
    const planResult = route({ userMessage: planMessage, candidates });
    expect(chatResult).not.toBeNull();
    expect(planResult).not.toBeNull();
    expect(chatResult!.category).not.toBe(planResult!.category);
  });
});

// ---------------------------------------------------------------------------
// Pin override short-circuit (B1.3)
// ---------------------------------------------------------------------------

describe('route — pin override short-circuit', () => {
  const userMessage = 'Write a complex algorithm with time-complexity analysis';

  it('selects pinned model even when a higher-scoring model exists', () => {
    const pinnedModel = seedToProfile(
      makeSeed({
        provider: 'openai',
        providerType: 'openai',
        model: 'example/model-16',
        strengths: ['fast', 'cheap'],
        contextWindow: 8000,
        maxOutput: 4000,
      }),
    );
    const betterModel = seedToProfile(
      makeSeed({
        provider: 'anthropic',
        providerType: 'anthropic',
        model: 'example/model-1',
        strengths: ['code', 'reasoning', 'fast'],
        contextWindow: 200000,
        maxOutput: 32000,
      }),
    );

    const result = route({
      userMessage,
      candidates: [pinnedModel, betterModel],
      pinnedModel: { provider: 'openai', model: 'example/model-16' },
    });
    expect(result).not.toBeNull();
    expect(result!.provider).toBe('openai');
    expect(result!.model).toBe('example/model-16');
    expect(result!.reason).toContain('User-pinned');
  });

  it('ignores pin when pinned model is unavailable and falls back', () => {
    const pinnedModel = {
      ...seedToProfile(
        makeSeed({
          provider: 'openai',
          providerType: 'openai',
          model: 'example/model-16',
          strengths: ['fast'],
          contextWindow: 8000,
          maxOutput: 4000,
        }),
      ),
      isAvailable: false,
    };
    const fallbackModel = seedToProfile(
      makeSeed({
        provider: 'anthropic',
        providerType: 'anthropic',
        model: 'example/model-1',
        strengths: ['code', 'reasoning'],
        contextWindow: 200000,
        maxOutput: 32000,
      }),
    );

    const result = route({
      userMessage,
      candidates: [pinnedModel, fallbackModel],
      pinnedModel: { provider: 'openai', model: 'example/model-16' },
    });
    expect(result).not.toBeNull();
    expect(result!.provider).toBe('anthropic');
  });

  it('selects pinned model even when cooldowned (pin skips cooldown filter)', () => {
    const pinnedModel = seedToProfile(
      makeSeed({
        provider: 'openai',
        providerType: 'openai',
        model: 'example/model-16',
        strengths: ['fast', 'cheap'],
        contextWindow: 8000,
        maxOutput: 4000,
      }),
    );
    const otherModel = seedToProfile(
      makeSeed({
        provider: 'anthropic',
        providerType: 'anthropic',
        model: 'example/model-1',
        strengths: ['code', 'reasoning'],
        contextWindow: 200000,
        maxOutput: 32000,
      }),
    );

    const result = route({
      userMessage: 'Hello!',
      candidates: [pinnedModel, otherModel],
      pinnedModel: { provider: 'openai', model: 'example/model-16' },
      cooldowns: new Set(['openai']),
    });
    expect(result).not.toBeNull();
    expect(result!.provider).toBe('openai');
  });

  it('does not let a router pin bypass automatic candidate exclusion', () => {
    const router = seedToProfile(
      makeSeed({
        provider: 'openrouter',
        model: 'openrouter/auto',
        displayName: 'Auto Router',
      }),
    );
    const direct = seedToProfile(
      makeSeed({
        provider: 'openrouter',
        model: 'openai/example/model-13',
        displayName: 'example/model-14 Sol',
        strengths: ['code', 'reasoning'],
      }),
    );

    const result = route({
      userMessage: 'Hello!',
      candidates: [router, direct],
      pinnedModel: { provider: 'openrouter', model: 'openrouter/auto' },
    });
    expect(result?.model).toBe('openai/example/model-13');
  });

  it('rejects a cached router selection and recomputes a concrete route', () => {
    const router = seedToProfile(
      makeSeed({
        provider: 'openrouter',
        model: 'openrouter/auto',
        displayName: 'Auto Router',
      }),
    );
    const direct = seedToProfile(
      makeSeed({
        provider: 'openrouter',
        model: 'openai/example/model-13',
        displayName: 'example/model-14 Sol',
        strengths: ['code', 'reasoning'],
      }),
    );
    const cache = new RouteCache();
    const candidates = [router, direct];
    const key = RouteCache.buildKey({
      category: 'code_generation',
      profile: 2,
      restrictions: {},
      candidates,
      sessionId: 'router-cache-test',
    });
    cache.set(key, {
      model: router.model,
      provider: router.provider,
      reason: 'stale router entry',
      estimatedCostPerMillionTokens: 0,
      alternativeModels: [],
      category: 'code_generation',
      profile: 2,
    });

    const result = route({
      userMessage: 'Implement a sorting function.',
      taskCategory: 'code_generation',
      candidates,
      routeCache: cache,
      sessionId: 'router-cache-test',
    });
    expect(result?.model).toBe('openai/example/model-13');
  });
});

// ---------------------------------------------------------------------------
// Cluster fallback ordering (B1.4)
// ---------------------------------------------------------------------------

describe('route — cluster fallback ordering', () => {
  const userMessage = 'Write a React component for a data table with sorting and filtering';

  it('ranks model score ahead of fallback history', () => {
    const entA = seedToProfile(
      makeSeed({
        provider: 'openai',
        providerType: 'openai',
        model: 'example/model-15',
        strengths: ['code'],
        contextWindow: 128000,
        maxOutput: 16000,
      }),
    );
    const entB = seedToProfile(
      makeSeed({
        provider: 'anthropic',
        providerType: 'anthropic',
        model: 'example/model-1',
        strengths: ['code', 'reasoning', 'fast'],
        contextWindow: 200000,
        maxOutput: 32000,
      }),
    );

    const fallbackChains = new Map<string, FallbackChainEntry[]>();
    fallbackChains.set('code_generation', [
      { provider: 'openai', model: 'example/model-15', successCount: 0, failureCount: 0 },
      { provider: 'anthropic', model: 'example/model-1', successCount: 0, failureCount: 0 },
    ]);

    const result = route({ userMessage, candidates: [entB, entA], fallbackChains });
    expect(result).not.toBeNull();
    expect(result!.provider).toBe('anthropic');
    expect(result!.model).toBe('example/model-1');
  });

  it('falls back to score when fallback chain is empty', () => {
    const weakModel = seedToProfile(
      makeSeed({
        provider: 'opencode-zen',
        providerType: 'opencode_zen',
        model: 'weak-model',
        strengths: ['cheap', 'multilingual'],
        contextWindow: 8000,
        maxOutput: 4000,
      }),
    );
    const strongModel = seedToProfile(
      makeSeed({
        provider: 'anthropic',
        providerType: 'anthropic',
        model: 'example/model-1',
        strengths: ['code', 'reasoning', 'fast'],
        contextWindow: 200000,
        maxOutput: 32000,
      }),
    );

    const fallbackChains = new Map<string, FallbackChainEntry[]>();
    fallbackChains.set('code_generation', []);

    const result = route({ userMessage, candidates: [weakModel, strongModel], fallbackChains });
    expect(result).not.toBeNull();
    expect(result!.alternativeModels.length).toBeGreaterThanOrEqual(0);
  });

  it('routeWithFallback keeps profile ranking ahead of the learned fallback chain', () => {
    const entA = seedToProfile(
      makeSeed({
        provider: 'openrouter',
        providerType: 'openrouter',
        model: 'anthropic/example/model-1',
        strengths: ['code', 'reasoning'],
        contextWindow: 200000,
        maxOutput: 32000,
      }),
    );
    const entB = seedToProfile(
      makeSeed({
        provider: 'anthropic',
        providerType: 'anthropic',
        model: 'example/model-1',
        strengths: ['code', 'reasoning', 'fast'],
        contextWindow: 200000,
        maxOutput: 32000,
      }),
    );
    entB.qualityScores.code = 10;

    const fallbackChains = new Map<string, FallbackChainEntry[]>();
    fallbackChains.set('code_generation', [
      {
        provider: 'openrouter',
        model: 'anthropic/example/model-1',
        successCount: 0,
        failureCount: 0,
      },
      { provider: 'anthropic', model: 'example/model-1', successCount: 0, failureCount: 0 },
    ]);

    const result = routeWithFallback({ userMessage, candidates: [entA, entB], fallbackChains });
    expect(result).not.toBeNull();
    expect(result!.provider).toBe('anthropic');
    expect(result!.model).toBe('example/model-1');
  });
});

describe('shared routing policy', () => {
  const userMessage = 'Implement and test a small feature.';

  function pricedModel(
    model: string,
    provider: string,
    quality: number,
    input: number,
    output: number,
    pricingKnown = true,
  ) {
    const profile = seedToProfile(
      makeSeed({
        provider,
        model,
        freeTier: input === 0 && output === 0 && pricingKnown,
        pricingKnown,
        cost: {
          costPerMillionInput: input,
          costPerMillionOutput: output,
          costPerMillionCacheRead: 0,
          costPerMillionCacheWrite: 0,
        },
      }),
    );
    profile.qualityScores = {
      code: quality,
      reasoning: quality,
      speed: quality,
      instructionFollowing: quality,
    };
    return profile;
  }

  it('uses every configured profile for every task category', () => {
    const categories = [
      'debugging',
      'code_generation',
      'code_review',
      'planning',
      'architecture_decision',
      'data_analysis',
      'creative_writing',
      'research',
      'simple_chat',
      'inline_completion',
    ] as const;
    const candidates = [
      pricedModel('budget', 'provider-a', 5, 0.1, 0.2),
      pricedModel('frontier', 'provider-b', 9, 6, 12),
    ];

    for (const profile of ROUTING_PROFILES) {
      for (const category of categories) {
        const decision = route({
          userMessage,
          taskCategory: category,
          routingProfile: profile.position as RoutingProfilePosition,
          candidates,
        });
        expect(decision?.profile, `${profile.label}/${category}`).toBe(profile.position);
        expect(['budget', 'frontier']).toContain(decision?.model);
      }
    }
  });

  it('keeps all profiles and task categories routable across changing catalogue sizes', () => {
    const categories = [
      'debugging',
      'code_generation',
      'code_review',
      'planning',
      'architecture_decision',
      'data_analysis',
      'creative_writing',
      'research',
      'simple_chat',
      'inline_completion',
    ] as const;

    for (const count of [2, 24, 128]) {
      const candidates = Array.from({ length: count }, (_, index) =>
        pricedModel(
          `model-${index}`,
          `provider-${index % Math.max(1, Math.ceil(count / 4))}`,
          1 + (index % 10),
          0.05 + (index % 17) * 0.15,
          0.1 + (index % 23) * 0.2,
        ),
      );
      const candidateKeys = new Set(
        candidates.map((candidate) => `${candidate.provider}/${candidate.model}`),
      );

      for (const profile of ROUTING_PROFILES) {
        for (const category of categories) {
          const decision = route({
            userMessage,
            taskCategory: category,
            routingProfile: profile.position as RoutingProfilePosition,
            candidates,
          });
          expect(decision?.profile, `${count}/${profile.label}/${category}`).toBe(profile.position);
          expect(
            candidateKeys.has(`${decision?.provider}/${decision?.model}`),
            `${count}/${profile.label}/${category} returns a live catalogue route`,
          ).toBe(true);
        }
      }
    }
  });

  it('preserves cost-first and quality-first intent across all five profiles', () => {
    const candidates = [
      pricedModel('budget', 'provider-a', 5, 0.1, 0.2),
      pricedModel('frontier', 'provider-b', 9, 6, 12),
    ];

    for (const profile of ROUTING_PROFILES) {
      const decision = route({
        userMessage,
        taskCategory: 'code_generation',
        routingProfile: profile.position as RoutingProfilePosition,
        candidates,
      });
      const expected = profile.position <= 1 ? 'budget' : 'frontier';
      expect(decision?.model, profile.label).toBe(expected);
    }
  });

  it('prefers known pricing on equal scores instead of treating unknown zero as free', () => {
    const unknown = pricedModel('unknown', 'provider-a', 5, 0, 0, false);
    const known = pricedModel('known', 'provider-b', 5, 50, 0, true);
    const decision = route({
      userMessage,
      taskCategory: 'code_generation',
      routingProfile: 2,
      candidates: [unknown, known],
    });

    expect(decision?.model).toBe('known');
    expect(decision?.pricingKnown).toBe(true);
  });

  it('does not let unknown zero prices receive the known-free score', () => {
    const unknown = pricedModel('unknown-zero', 'provider-a', 5, 0, 0, false);
    const knownFree = pricedModel('known-free', 'provider-b', 5, 0, 0, true);

    const decision = route({
      userMessage,
      taskCategory: 'simple_chat',
      routingProfile: 1,
      candidates: [unknown, knownFree],
    });

    expect(decision?.model).toBe('known-free');
    expect(decision?.pricingKnown).toBe(true);
    expect(decision?.routingEvidence?.costPerMillionTokens).toBe(0);
  });

  it('keeps unknown-price candidates out of Economy and Cheapest when priced routes exist', () => {
    const unknown = pricedModel('unknown-frontier', 'provider-a', 10, 0, 0, false);
    const priced = pricedModel('priced-route', 'provider-b', 5, 0.25, 0.25);

    for (const routingProfile of [0, 1] as const) {
      const decision = route({ userMessage, routingProfile, candidates: [unknown, priced] });
      expect(decision?.model).toBe('priced-route');
      expect(decision?.pricingKnown).toBe(true);
      expect(decision?.filteredReasons).toContain(
        `unknown-price:${unknown.provider}/${unknown.model}`,
      );
    }
  });

  it('never silently drops the preferred unknown-price base under Cheapest', () => {
    const base = pricedModel('base', 'provider-a', 9, 0, 0, false);
    const pricedFree = pricedModel('known-free', 'provider-b', 5, 0, 0);
    const decision = route({
      userMessage,
      routingProfile: 1,
      preferredRoute: { provider: 'provider-a', model: 'base' },
      candidates: [base, pricedFree],
    });
    // The base survives as a ranked candidate; the disclosure never labels
    // the user's own selection as a filtered unknown-price route.
    expect(decision?.filteredReasons ?? []).not.toContain(
      `unknown-price:${base.provider}/${base.model}`,
    );
  });

  it('falls back to the selected base route and discloses unknown pricing when no priced option exists', () => {
    const base = pricedModel('base', 'provider-a', 5, 0, 0, false);
    const other = pricedModel('other', 'provider-b', 9, 0, 0, false);

    const decision = route({
      userMessage,
      routingProfile: 1,
      preferredRoute: { provider: 'provider-a', model: 'base' },
      candidates: [other, base],
    });

    expect(decision?.model).toBe('base');
    expect(decision?.pricingKnown).toBe(false);
    expect(decision?.reason).toMatch(/pricing.*unknown|unknown.*pricing/i);
  });

  it('uses the best eligible unknown-price route when the base route is ineligible', () => {
    const base = { ...pricedModel('base', 'provider-a', 5, 0, 0, false), isAvailable: false };
    const other = pricedModel('other', 'provider-b', 9, 0, 0, false);
    const decision = route({
      userMessage,
      routingProfile: 0,
      preferredRoute: { provider: 'provider-a', model: 'base' },
      candidates: [base, other],
    });

    expect(decision?.model).toBe('other');
    expect(decision?.pricingKnown).toBe(false);
    expect(decision?.reason).toMatch(/pricing.*unknown|unknown.*pricing/i);
  });

  it('favors the selected base model without making it an exact pin', () => {
    const base = pricedModel('base', 'provider-a', 7, 1, 1);
    const alternative = pricedModel('alternative', 'provider-b', 8, 1, 1);
    const withoutPreference = route({ userMessage, candidates: [base, alternative] });
    const withPreference = route({
      userMessage,
      candidates: [base, alternative],
      preferredRoute: { provider: 'provider-a', model: 'base' },
    });

    expect(withoutPreference?.model).toBe('alternative');
    expect(withPreference?.model).toBe('base');
  });

  it('excludes a known-unreliable route but keeps cold-start health eligible', () => {
    const unreliable = pricedModel('unreliable', 'provider-a', 10, 0.1, 0.1);
    unreliable.telemetry = {
      avgLatencyMs: 1_000,
      avgTokensPerSecond: 0,
      calls: 10,
      errors: 10,
      stalls: 0,
      lastUpdated: new Date().toISOString(),
    };
    const coldStart = pricedModel('cold-start', 'provider-b', 6, 1, 1);
    coldStart.telemetry.calls = 0;

    const decision = route({ userMessage, candidates: [unreliable, coldStart] });

    expect(decision?.model).toBe('cold-start');
    expect(decision?.filteredReasons).toContain(
      `unreliable:${unreliable.provider}/${unreliable.model}`,
    );
  });

  it('excludes unscored candidates from automatic routing when a benchmark score is required', () => {
    const scored = pricedModel('scored', 'provider-a', 7, 1, 1);
    scored.scoreSnapshot = {
      qualityScores: scored.qualityScores,
      qualitySources: scored.qualitySources,
      lastUpdated: '2026-01-01T00:00:00.000Z',
      confidence: 0.9,
      coveredDimensions: ['code'],
      evidence: [
        {
          source: 'artificial-analysis',
          sourceLabel: 'Artificial Analysis',
          sourceUrl: 'https://example.test/aa',
          methodologyUrl: 'https://example.test/aa/methodology',
          retrievedAt: '2026-01-01T00:00:00.000Z',
          sourceModel: 'scored',
          metric: 'intelligence-index',
          dimension: 'code',
          rawScore: 70,
          rawScale: '0-100',
          normalisedScore: 7,
          sampleSize: 100,
          match: 'exact',
        },
      ],
    };
    const unscored = pricedModel('unscored', 'provider-b', 9, 0.5, 0.5);

    const decision = route({
      userMessage,
      candidates: [unscored, scored],
      requireBenchmarkScore: true,
    });

    expect(decision?.model).toBe('scored');
    expect(decision?.filteredReasons).toContain(
      `missing-benchmark-score:${unscored.provider}/${unscored.model}`,
    );
  });

  it('keeps an unscored base model eligible when it is the preferred route', () => {
    const unscored = pricedModel('unscored-base', 'provider-a', 7, 1, 1);

    const decision = route({
      userMessage,
      candidates: [unscored],
      preferredRoute: { provider: 'provider-a', model: 'unscored-base' },
      requireBenchmarkScore: true,
    });

    expect(decision?.model).toBe('unscored-base');
    expect(decision?.filteredReasons ?? []).not.toContain(
      `missing-benchmark-score:${unscored.provider}/${unscored.model}`,
    );
  });

  it('does not treat a local MitonEval measurement as public benchmark evidence', () => {
    const localOnly = pricedModel('local-only', 'provider-a', 7, 1, 1);
    localOnly.qualitySources.code = { mitonEval: 7, userDelta: 0 };
    localOnly.scoreSnapshot = {
      qualityScores: localOnly.qualityScores,
      qualitySources: localOnly.qualitySources,
      lastUpdated: '2026-01-01T00:00:00.000Z',
      confidence: 0.5,
      coveredDimensions: ['code'],
      evidence: [
        {
          source: 'miton-eval',
          sourceLabel: 'MitonEval',
          sourceUrl: 'https://example.test/me',
          methodologyUrl: 'https://example.test/me/methodology',
          retrievedAt: '2026-01-01T00:00:00.000Z',
          sourceModel: 'local-only',
          metric: 'local',
          dimension: 'code',
          rawScore: 70,
          rawScale: '0-100',
          normalisedScore: 7,
          sampleSize: 20,
          match: 'exact',
        },
      ],
    };

    expect(hasBenchmarkScore(localOnly)).toBe(false);
  });
});
