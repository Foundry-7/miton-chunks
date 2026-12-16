import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LLMProvider } from './shared-types';
import { seedToProfile } from './pathfinder-shim';
import { MODELS_SEED } from './pathfinder-shim';
import {
  routeCliPrompt,
  cliRouteWithFallback,
  cliRoutingCandidates,
  excludeFreeTierWhenPaidExists,
  applyCatalogueQualityObservations,
  modelProfileFromProviderModel,
} from './routing';
import { readUsageRecords } from './usageLedger';
import {
  loadModelsDevCatalogue,
  loadMitonQualityObservations,
  modelsDevRowsFor,
  providerModelFromRow,
} from '../catalogue-client/modelsDevCatalogue';
import { treasuryHeadroomFromUsage } from './planUsage';
import type { CatalogueFactsQualityObservation } from './shared-types';

vi.mock('../catalogue-client/modelsDevCatalogue', () => ({
  loadMitonQualityObservations: vi.fn(async () => []),
  loadModelsDevCatalogue: vi.fn(async () => ({})),
  modelsDevRowsFor: vi.fn(() => ({})),
  providerModelFromRow: vi.fn(() => ({})),
}));
vi.mock('./usageLedger', () => ({
  readUsageRecords: vi.fn(async () => []),
}));
vi.mock('./planUsage', () => ({
  treasuryHeadroomFromUsage: vi.fn(() => undefined),
}));

function seedProvider(providerId: string, modelIds: readonly string[]): LLMProvider {
  const advertised = MODELS_SEED.filter(
    (entry) => entry.provider === providerId && modelIds.includes(entry.model),
  );
  return {
    info: {
      id: providerId,
      name: providerId,
      providerType: 'anthropic',
      requiresCredentials: true,
      models: advertised.map((entry) => ({
        id: entry.model,
        displayName: entry.displayName,
        contextWindow: entry.contextWindow,
        maxOutput: entry.maxOutput,
        supportsTools: entry.capabilities.supportsTools,
        supportsImages: entry.capabilities.supportsImages,
        supportsThinking: entry.capabilities.supportsThinking,
        supportsPromptCache: entry.capabilities.supportsPromptCache,
        supportsJsonMode: entry.capabilities.supportsJsonMode,
        costPerMillionInput: entry.cost.costPerMillionInput,
        costPerMillionOutput: entry.cost.costPerMillionOutput,
        costPerMillionCacheRead: entry.cost.costPerMillionCacheRead,
        costPerMillionCacheWrite: entry.cost.costPerMillionCacheWrite,
      })),
    },
    async *stream() {
      return;
    },
  };
}

const ANTHROPIC_3 = ['example/model-27', 'example/model-1', 'example/model-28'];

/**
 * ADR-0339 gates CLI routing at public benchmark evidence, which production
 * gets from signed quality observations. Give every seed-advertised model an
 * identical AA score so rankings stay cost/capability-driven as before.
 */
function scoredSeedObservations(): CatalogueFactsQualityObservation[] {
  const retrievedAt = new Date().toISOString();
  const modelIds = new Set<string>([...MODELS_SEED.map((entry) => entry.model), 'example/model-59']);
  return [...modelIds].flatMap((sourceModel) => {
    const normalisedScore = sourceModel === 'example/model-8' ? 5 : 7;
    const base = {
      source: 'artificial-analysis' as const,
      sourceLabel: 'Artificial Analysis',
      sourceUrl: 'https://artificialanalysis.ai/models',
      methodologyUrl: 'https://artificialanalysis.ai/methodology/intelligence-benchmarking',
      retrievedAt,
      sourceModel,
      rawScore: normalisedScore * 10,
      rawScale: '0–100 index',
      normalisedScore,
      sampleSize: null,
    };
    return ['code', 'reasoning', 'speed', 'instructionFollowing'].map((dimension) => ({
      ...base,
      metric: `Artificial Analysis ${dimension} index`,
      dimension: dimension as 'code' | 'reasoning' | 'speed' | 'instructionFollowing',
    }));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readUsageRecords).mockResolvedValue([]);
  vi.mocked(treasuryHeadroomFromUsage).mockReturnValue(undefined);
  vi.mocked(loadMitonQualityObservations).mockResolvedValue(scoredSeedObservations());
});

describe('CLI pathfinder routing (B05 closure)', () => {
  it('uses signed public-score evidence for Qwen effort variants instead of estimates', () => {
    const model = {
      id: 'qwen/qwen3.8-27b',
      displayName: 'Qwen3.8 27B',
      contextWindow: 200_000,
      maxOutput: 32_000,
      supportsTools: true,
      supportsImages: false,
      supportsThinking: true,
      supportsPromptCache: true,
      supportsJsonMode: true,
      costPerMillionInput: 0.2,
      costPerMillionOutput: 0.8,
    } as LLMProvider['info']['models'][number] & {
      readonly costPerMillionInput: number;
      readonly costPerMillionOutput: number;
    };
    const provider = seedProvider('openrouter', []);
    const profile = modelProfileFromProviderModel(provider, model, 'qwen');
    const enriched = applyCatalogueQualityObservations(
      [profile],
      new Map([[`${profile.provider}/${profile.model}`, 'qwen']]),
      [
        {
          source: 'artificial-analysis',
          sourceLabel: 'Artificial Analysis',
          sourceUrl: 'https://artificialanalysis.ai/models',
          methodologyUrl: 'https://artificialanalysis.ai/methodology/intelligence-benchmarking',
          retrievedAt: '2026-09-08T00:00:00.000Z',
          sourceModel: 'Qwen3.8 27B (medium)',
          metric: 'Artificial Analysis Intelligence Index',
          dimension: 'reasoning',
          rawScore: 73,
          rawScale: '0–100 index',
          normalisedScore: 7.3,
          sampleSize: null,
          evidenceKind: 'composite',
          publisher: 'lab',
          sourcePriority: 1,
        },
        {
          source: 'artificial-analysis',
          sourceLabel: 'Artificial Analysis',
          sourceUrl: 'https://artificialanalysis.ai/models',
          methodologyUrl: 'https://artificialanalysis.ai/methodology/intelligence-benchmarking',
          retrievedAt: '2026-09-08T00:00:00.000Z',
          sourceModel: 'Qwen3.8 27B (xhigh)',
          metric: 'Artificial Analysis Intelligence Index',
          dimension: 'reasoning',
          rawScore: 81,
          rawScale: '0–100 index',
          normalisedScore: 8.1,
          sampleSize: null,
          evidenceKind: 'composite',
          publisher: 'lab',
          sourcePriority: 1,
        },
      ],
    );
    expect(enriched[0]?.qualityScores.reasoning).toBeCloseTo(7.7);
    expect(enriched[0]?.scoreSnapshot?.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourceModel: 'Qwen3.8 27B (medium)', match: 'variant' }),
        expect.objectContaining({ sourceModel: 'Qwen3.8 27B (xhigh)', match: 'variant' }),
      ]),
    );
  });

  it('returns null when the provider advertises fewer than two seed models', async () => {
    const provider = seedProvider('anthropic', ['example/model-27']);
    expect(await routeCliPrompt(provider, 'write a sort function', 2)).toBeNull();
    expect(await cliRouteWithFallback(provider, 'write a sort function', 2)).toBeNull();
  });

  it('routes a prompt and reports category, alternatives and cost', async () => {
    const provider = seedProvider('anthropic', ANTHROPIC_3);
    const decision = await routeCliPrompt(provider, 'write a function that sorts a list', 2);
    expect(decision).not.toBeNull();
    expect(decision?.category).toBeTruthy();
    expect(decision?.alternativeModels.length).toBeGreaterThan(0);
    expect(decision?.estimatedCostPerMillionTokens).toBeGreaterThan(0);
  });

  it('routes away from a model the ledger shows is slow in auto health mode', async () => {
    const provider = seedProvider('anthropic', ANTHROPIC_3);
    const slowHaiku = {
      timestamp: Date.now() - 60_000,
      projectRoot: '/work/project',
      sessionId: null,
      providerId: 'anthropic',
      model: 'example/model-28',
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0.001,
      costSource: 'catalogue',
      billingClass: 'payg',
      outcome: 'success',
      latencyMs: 9000,
      errorCount: 0,
      stallCount: 0,
    } as const;
    vi.mocked(readUsageRecords).mockResolvedValue([...Array.from({ length: 6 }, () => slowHaiku)]);

    const unhealthy = await routeCliPrompt(provider, 'write a sort function', 2, {
      healthMode: 'auto',
    });
    const blind = await routeCliPrompt(provider, 'write a sort function', 2, {
      healthMode: 'off',
    });
    expect(unhealthy?.model).not.toBe('example/model-28');
    expect(unhealthy?.model).not.toBe(blind?.model);
  });

  it('keeps manual health mode from changing routes while auto blends the ledger', async () => {
    const provider = seedProvider('anthropic', ANTHROPIC_3);
    const slowHaiku = {
      timestamp: Date.now() - 60_000,
      projectRoot: '/work/project',
      sessionId: null,
      providerId: 'anthropic',
      model: 'example/model-28',
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0.001,
      costSource: 'catalogue',
      billingClass: 'payg',
      outcome: 'success',
      latencyMs: 9000,
      errorCount: 0,
      stallCount: 0,
    } as const;
    vi.mocked(readUsageRecords).mockResolvedValue([...Array.from({ length: 6 }, () => slowHaiku)]);

    const auto = await routeCliPrompt(provider, 'write a sort function', 2, {
      healthMode: 'auto',
    });
    const manual = await routeCliPrompt(provider, 'write a sort function', 2, {
      healthMode: 'manual',
    });
    const off = await routeCliPrompt(provider, 'write a sort function', 2, {
      healthMode: 'off',
    });
    expect(auto?.model).not.toBe('example/model-28');
    expect(manual?.model).toBe(off?.model);
  });

  it('keeps a verified zero-cost route when the plan budget is exhausted', async () => {
    const provider = seedProvider('anthropic', ANTHROPIC_3);
    const zen = seedProvider('opencode-zen', ['example/model-8']);
    vi.mocked(treasuryHeadroomFromUsage).mockReturnValue({
      status: 'critical',
      ratio: 1,
      usedUsd: 12,
      budgetUsd: 12,
    });
    const prompt = 'write a sort function';
    const opts = { planId: 'opencode-go', model: 'example/model-1' } as const;
    expect(await routeCliPrompt(provider, prompt, 2, opts)).toBeNull();
    const route = await routeCliPrompt(provider, prompt, 2, {
      ...opts,
      providers: [provider, zen],
      routingScope: 'all',
    });
    expect(route?.model).toBe('example/model-8');
    expect(route?.alternativeModels).toEqual([]);
  });

  it('overlays cached models.dev prices on opencode-zen candidates', async () => {
    const provider = seedProvider('opencode-zen', ['example/model-38', 'example/model-39']);
    vi.mocked(modelsDevRowsFor).mockReturnValue({
      'example/model-38': {} as never,
      'example/model-39': {} as never,
    });
    vi.mocked(providerModelFromRow).mockReturnValue({
      id: 'example/model-38',
      displayName: 'MiniMax M2.7 (OpenCode Zen)',
      contextWindow: 128_000,
      maxOutput: 32_768,
      supportsTools: true,
      supportsImages: false,
      supportsThinking: false,
      supportsPromptCache: false,
      supportsJsonMode: true,
      costPerMillionInput: 1,
      costPerMillionOutput: 2,
    });
    const decision = await routeCliPrompt(provider, 'write a sort function', 2);
    expect(decision).not.toBeNull();
    expect(decision?.estimatedCostPerMillionTokens).toBe(3);
    expect(loadModelsDevCatalogue).toHaveBeenCalledWith(
      expect.objectContaining({ refresh: false }),
    );
  });

  it('filters tool-less candidates when the agent requires tools', async () => {
    const provider = seedProvider('ollama', ['codellama:34b', 'llama3.3']);
    const decision = await routeCliPrompt(provider, 'write a sort function', 2, {
      restrictions: { mustSupportTools: true },
    });
    expect(decision?.model).toBe('llama3.3');
  });

  it('treats only Ollama rows with on-device discovery evidence as local', () => {
    const provider = seedProvider('ollama', ['llama3.3']);
    const model = provider.info.models[0];
    const proven = { ...model, onDevice: true };
    const forwarded = { ...model, onDevice: false };
    expect(modelProfileFromProviderModel(provider, proven, 'llama').isLocal).toBe(true);
    expect(modelProfileFromProviderModel(provider, forwarded, 'llama').isLocal).toBe(false);
    expect(modelProfileFromProviderModel(provider, model, 'llama').isLocal).toBe(false);
  });

  it('restricts to image-capable models when the turn has attachments', async () => {
    const provider = seedProvider('anthropic', ANTHROPIC_3);
    const decision = await routeCliPrompt(provider, 'describe this screenshot', 2, {
      restrictions: { mustSupportImages: true, mustSupportTools: true },
    });
    expect(decision).not.toBeNull();
    const profile = MODELS_SEED.find(
      (entry) => entry.provider === decision?.provider && entry.model === decision?.model,
    );
    expect(profile?.capabilities.supportsImages).toBe(true);
  });

  it('accepts in-session state: cached decision, session mix and cooldowns', async () => {
    const provider = seedProvider('anthropic', ANTHROPIC_3);
    const first = await routeCliPrompt(provider, 'write a sort function', 2, {
      cachedDecision: null,
      cooldowns: new Set(['other-provider']),
      sessionMix: {
        mix: {
          totalInputTokens: 1000,
          totalOutputTokens: 500,
          totalCacheReadTokens: 400,
          totalCacheWriteTokens: 0,
          sampleSize: 6,
          cacheHitRatio: 0.286,
          inputOutputRatio: 0.333,
          lastUpdated: new Date().toISOString(),
        },
        categoryMedianUsdPerMillion: 0,
        effectiveUsdPerMillion: 0,
      },
    });
    expect(first).not.toBeNull();
  });
});

describe('CLI pathfinder multi-provider candidates', () => {
  it('can hop to another configured provider', async () => {
    const anthropic = seedProvider('anthropic', ANTHROPIC_3);
    const openaiModels = MODELS_SEED.filter((entry) => entry.provider === 'openai')
      .map((entry) => entry.model)
      .slice(0, 3);
    if (openaiModels.length < 2) return;
    const openai = seedProvider('openai', openaiModels);
    const decision = await routeCliPrompt(anthropic, 'write a function that sorts a list', 2, {
      providers: [anthropic, openai],
      routingScope: 'all',
    });
    expect(decision).not.toBeNull();
    expect(['anthropic', 'openai']).toContain(decision?.provider);
  });

  it('stays on the active provider in same-provider scope', async () => {
    const anthropic = seedProvider('anthropic', ANTHROPIC_3);
    const openaiModels = MODELS_SEED.filter((entry) => entry.provider === 'openai')
      .map((entry) => entry.model)
      .slice(0, 3);
    if (openaiModels.length < 2) return;
    const openai = seedProvider('openai', openaiModels);
    const decision = await routeCliPrompt(anthropic, 'write a function that sorts a list', 2, {
      providers: [anthropic, openai],
      routingScope: 'same-provider',
    });
    expect(decision?.provider).toBe('anthropic');
  });
});

describe('CLI free-tier last-resort routing', () => {
  it('keeps connected free rows in first-pass Pathfinder', () => {
    const paid = MODELS_SEED.find(
      (entry) => entry.provider === 'anthropic' && entry.model === 'example/model-1',
    );
    const free = seedToProfile(
      MODELS_SEED.find(
        (entry) => entry.provider === 'opencode-zen' && entry.model === 'example/model-8',
      )!,
    );
    expect(paid).toBeDefined();
    const connectedOpenRouterFree = { ...free, provider: 'openrouter' };
    const filtered = excludeFreeTierWhenPaidExists([seedToProfile(paid!), connectedOpenRouterFree]);
    expect(filtered.map((candidate) => candidate.provider)).toEqual(['anthropic', 'openrouter']);
  });

  it('keeps keyed OpenCode Zen free rows in the normal candidate set', () => {
    const paid = MODELS_SEED.find(
      (entry) => entry.provider === 'anthropic' && entry.model === 'example/model-1',
    );
    const free = MODELS_SEED.find(
      (entry) => entry.provider === 'opencode-zen' && entry.model === 'example/model-8',
    );
    expect(paid).toBeDefined();
    expect(free).toBeDefined();
    if (paid === undefined || free === undefined) return;
    const filtered = excludeFreeTierWhenPaidExists([seedToProfile(paid), seedToProfile(free)]);
    expect(filtered.map((candidate) => candidate.provider)).toEqual(['anthropic', 'opencode-zen']);
  });

  it('keeps keyed OpenRouter free rows in the normal candidate set', () => {
    const paid = MODELS_SEED.find(
      (entry) => entry.provider === 'anthropic' && entry.model === 'example/model-1',
    );
    const free = seedToProfile(
      MODELS_SEED.find(
        (entry) => entry.provider === 'opencode-zen' && entry.model === 'example/model-8',
      )!,
    );
    expect(paid).toBeDefined();
    const connectedOpenRouterFree = { ...free, provider: 'openrouter' };
    const filtered = excludeFreeTierWhenPaidExists([seedToProfile(paid!), connectedOpenRouterFree]);
    expect(filtered.map((candidate) => candidate.provider)).toEqual(['anthropic', 'openrouter']);
  });

  it.each([0, 2] as const)(
    'does not auto-pick Flash Free on profile %i when Anthropic is reachable',
    async (profile) => {
      const anthropic = seedProvider('anthropic', ANTHROPIC_3);
      const zen = seedProvider('opencode-zen', ['example/model-8']);
      const decision = await routeCliPrompt(anthropic, 'write a sort function', profile, {
        providers: [anthropic, zen],
        routingScope: 'all',
      });
      expect(decision).not.toBeNull();
      const seed = MODELS_SEED.find(
        (entry) => entry.provider === decision?.provider && entry.model === decision?.model,
      );
      expect(seed?.freeTier).not.toBe(true);
      expect(decision?.model).not.toBe('example/model-8');
    },
  );

  it('picks Flash Free on the Cheapest profile when Anthropic is reachable', async () => {
    const anthropic = seedProvider('anthropic', ANTHROPIC_3);
    const zen = seedProvider('opencode-zen', ['example/model-8']);
    const decision = await routeCliPrompt(anthropic, 'write a sort function', 1, {
      providers: [anthropic, zen],
      routingScope: 'all',
    });
    expect(decision?.model).toBe('example/model-8');
  });

  it('may still pick a free-tier model on the fallback path', async () => {
    const anthropic = seedProvider('anthropic', ANTHROPIC_3);
    const zen = seedProvider('opencode-zen', ['example/model-8']);
    const decision = await cliRouteWithFallback(anthropic, 'write a sort function', 2, {
      providers: [anthropic, zen],
      routingScope: 'all',
      cooldowns: new Set(['anthropic']),
    });
    expect(decision?.model).toBe('example/model-8');
  });
});

describe('CLI catalogue-advertised routing candidates', () => {
  function advertisedProvider(
    providerId: string,
    models: LLMProvider['info']['models'],
  ): LLMProvider {
    return {
      info: {
        id: providerId,
        name: providerId,
        providerType: 'openai',
        requiresCredentials: true,
        models,
      },
      async *stream() {
        return;
      },
    };
  }

  const miniMaxM3 = {
    id: 'example/model-59',
    displayName: 'example/model-59',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    supportsTools: true,
    supportsImages: true,
    supportsThinking: true,
    supportsPromptCache: true,
    supportsJsonMode: false,
    costPerMillionInput: 0.3,
    costPerMillionOutput: 1.2,
  } as LLMProvider['info']['models'][number] & {
    readonly costPerMillionInput: number;
    readonly costPerMillionOutput: number;
  };

  it('includes example/model-59 from the adapter even though MODELS_SEED has no coding-plan row', async () => {
    const minimax = advertisedProvider('example/model-57', [miniMaxM3]);
    const profiles = await cliRoutingCandidates(minimax);
    expect(profiles).toEqual([
      expect.objectContaining({
        provider: 'example/model-57',
        model: 'example/model-59',
        freeTier: false,
      }),
    ]);
  });

  it('routes to example/model-59 when Example Provider is in cooldown', async () => {
    const minimax = advertisedProvider('example/model-57', [miniMaxM3]);
    const go = seedProvider('opencode-go', ['example/model-35', 'example/model-36']);
    const decision = await routeCliPrompt(minimax, 'write a sort function', 2, {
      providers: [minimax, go],
      routingScope: 'all',
      cooldowns: new Set(['opencode-go']),
    });
    expect(decision?.provider).toBe('example/model-57');
    expect(decision?.model).toBe('example/model-59');
  });
});
