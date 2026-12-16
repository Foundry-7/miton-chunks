import { describe, expect, it } from 'vitest';
import type { SeedModelEntry } from './shared-types';
import { seedToProfile } from './merge';
import { selectFallback } from './fallback';

function profile(
  provider: string,
  model: string,
  options: { pricingKnown?: boolean; input?: number; quality?: number; isLocal?: boolean } = {},
) {
  const score = options.quality ?? 5;
  const result = seedToProfile({
    provider,
    model,
    displayName: model,
    providerType: options.isLocal ? 'ollama' : 'openai',
    releaseDate: '',
    contextWindow: 32_000,
    maxOutput: 4_000,
    capabilities: {
      contextWindow: 32_000,
      maxOutput: 4_000,
      supportsTools: true,
      supportsImages: false,
      supportsThinking: false,
      supportsJsonMode: false,
      supportsPromptCache: false,
    },
    cost: {
      costPerMillionInput: options.input ?? 0,
      costPerMillionOutput: 0,
      costPerMillionCacheRead: 0,
      costPerMillionCacheWrite: 0,
    },
    pricingKnown: options.pricingKnown,
    strengths: options.isLocal ? ['local'] : [],
    summary: '',
    freeTier: options.isLocal ?? false,
  } satisfies SeedModelEntry);
  if (options.quality !== undefined) {
    result.qualityScores = {
      code: score,
      reasoning: score,
      speed: score,
      instructionFollowing: score,
    };
  }
  return result;
}

describe('selectFallback', () => {
  it('uses price confidence and active-profile scoring for recovery candidates', () => {
    const unknownFrontier = profile('provider-a', 'unknown', {
      pricingKnown: false,
      quality: 10,
    });
    const knownRoute = profile('provider-b', 'known', {
      pricingKnown: true,
      input: 0.5,
      quality: 1,
    });

    const fallback = selectFallback(
      [unknownFrontier, knownRoute],
      'failed',
      'provider-x',
      'code_generation',
      1,
    );

    expect(fallback?.model).toBe('known');
  });

  it('applies hard privacy and budget restrictions before selecting a fallback', () => {
    const remote = profile('provider-a', 'remote', { pricingKnown: true, input: 0.1 });
    const local = profile('ollama', 'local', { pricingKnown: true, isLocal: true });

    expect(
      selectFallback([remote, local], 'failed', 'provider-x', 'code_generation', 2, {
        restrictions: { localOnly: true, maxCostPerMillionTokens: 1 },
      })?.model,
    ).toBe('local');
    expect(
      selectFallback([remote], 'failed', 'provider-x', 'code_generation', 2, {
        restrictions: { localOnly: true },
      }),
    ).toBeNull();
  });
});
