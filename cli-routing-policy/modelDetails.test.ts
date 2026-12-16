import { describe, expect, it } from 'vitest';
import type { LLMProvider } from './shared-types';
import type { ModelsDevCatalogue } from '../catalogue-client/modelsDevCatalogue';
import {
  cacheHitPercent,
  formatCacheHitPercent,
  resolveModelContext,
  totalPromptTokens,
} from './modelDetails';

function provider(model: LLMProvider['info']['models'][number], id = 'openai'): LLMProvider {
  return {
    info: {
      id,
      name: id,
      providerType: 'openai',
      requiresCredentials: true,
      models: [model],
    },
    async *stream() {
      return;
    },
  };
}

describe('CLI model details', () => {
  it('calculates cache hits against all reported input categories', () => {
    expect(
      cacheHitPercent({ inputTokens: 100, cacheReadTokens: 50, cacheWriteTokens: 0 }),
    ).toBeCloseTo(33.3333);
    expect(formatCacheHitPercent(33.3333)).toBe('33.3%');
    expect(totalPromptTokens({ inputTokens: 100, cacheReadTokens: 50, cacheWriteTokens: 25 })).toBe(
      175,
    );
    expect(cacheHitPercent({ inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })).toBeNull();
  });

  it('resolves catalogue context and cache rates for a known model', () => {
    const details = resolveModelContext(
      provider({
        id: 'model-a',
        displayName: 'Example Model A',
        contextWindow: 128_000,
        maxOutput: 16_384,
        supportsTools: true,
        supportsImages: true,
        supportsThinking: true,
        supportsPromptCache: true,
        supportsJsonMode: true,
        contextSource: 'provider-catalogue',
      }, 'example'),
      'model-a',
    );
    expect(details).toMatchObject({
      contextWindow: 128_000,
      maxOutput: 16_384,
      availableInput: 111_616,
      contextSource: 'provider-catalogue',
      rateSource: 'provider-catalogue',
      cacheReadPerMillion: 0.25,
    });
  });

  it('uses a loaded refreshed catalogue instead of the vendored fallback', () => {
    const refreshed: ModelsDevCatalogue = {
      openai: {
        id: 'openai',
        name: 'OpenAI',
        models: {
          'example/model-17': {
            id: 'model-a',
            name: 'example/model-29',
            limit: { context: 2_000_000, output: 256_000 },
            cost: { input: 2, output: 8 },
          },
        },
      },
    };
    const details = resolveModelContext(
      provider({
        id: 'model-a',
        displayName: 'Example Model A',
        contextWindow: 0,
        maxOutput: 0,
        supportsTools: true,
        supportsImages: false,
        supportsThinking: true,
        supportsPromptCache: false,
        supportsJsonMode: true,
        contextSource: 'unknown',
      }),
      'example/model-17',
      refreshed,
    );

    expect(details).toMatchObject({
      contextWindow: 2_000_000,
      maxOutput: 256_000,
      inputPerMillion: 2,
      outputPerMillion: 8,
    });
  });

  it('keeps unrecognised model facts explicitly unknown', () => {
    const details = resolveModelContext(
      provider(
        {
          id: 'custom-model',
          displayName: 'Custom model',
          contextWindow: 32_000,
          maxOutput: 4_000,
          supportsTools: false,
          supportsImages: false,
          supportsThinking: false,
          supportsPromptCache: false,
          supportsJsonMode: false,
        },
        'custom',
      ),
      'custom-model',
    );
    expect(details.contextSource).toBe('unknown');
    expect(details.rateSource).toBe('unknown');
  });

  it('does not treat a known provider as a source of facts for an unknown model', () => {
    const details = resolveModelContext(
      provider(
        {
          id: 'provider-discovered-model',
          displayName: 'Provider discovered model',
          contextWindow: 32_000,
          maxOutput: 4_000,
          supportsTools: true,
          supportsImages: false,
          supportsThinking: false,
          supportsPromptCache: false,
          supportsJsonMode: false,
        },
        'openai',
      ),
      'provider-discovered-model',
    );
    expect(details.contextSource).toBe('unknown');
    expect(details.rateSource).toBe('unknown');
  });
});
