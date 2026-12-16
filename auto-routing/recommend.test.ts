import { describe, it, expect } from 'vitest';
import {
  computeRecommendation,
  recommendRoutingProfile,
  isRecommendationWorthSurfacing,
  isRoutingProfilePosition,
  CACHE_RATIO_THRESHOLD,
  LOW_CACHE_HIT_THRESHOLD,
  TELEMETRY_MIN_SAMPLE,
} from './recommend';
import type { RecommendationFacts } from './recommend';

function facts(overrides: Partial<RecommendationFacts>): RecommendationFacts {
  return {
    provider: 'anthropic',
    cacheCapable: true,
    cachePricingSignal: {
      cacheReadPrice: 0.3,
      inputPrice: 3,
      supplied: true,
    },
    ...overrides,
  };
}

describe('computeRecommendation — pure classifier', () => {
  it('returns Balanced / low for non-cache-capable providers', () => {
    const result = computeRecommendation(facts({ provider: 'ollama', cacheCapable: false }));
    expect(result.profile).toBe(2);
    expect(result.confidence).toBe('low');
    expect(result.reason).toMatch(/does not support prompt caching/i);
  });

  it('returns Balanced / medium when no cache-read price is supplied', () => {
    const result = computeRecommendation(
      facts({ provider: 'anthropic', cachePricingSignal: null }),
    );
    expect(result.profile).toBe(2);
    expect(result.confidence).toBe('medium');
    expect(result.reason).toMatch(/no cache-read price/i);
  });

  it('returns Balanced / medium when the cache-read price is supplied but not cheaper than 30% of input', () => {
    const result = computeRecommendation(
      facts({
        provider: 'openai',
        cachePricingSignal: { cacheReadPrice: 1.25, inputPrice: 2.5, supplied: true },
      }),
    );
    expect(result.profile).toBe(2);
    expect(result.confidence).toBe('medium');
    expect(result.reason).toMatch(/not meaningfully cheaper/i);
  });

  it('returns Cheapest / medium when pricing is cheap and no telemetry is supplied (ADR-0136)', () => {
    const result = computeRecommendation(facts({ provider: 'anthropic' }));
    expect(result.profile).toBe(1);
    expect(result.confidence).toBe('medium');
    expect(result.cacheHitRate).toBeUndefined();
    expect(result.estimatedSavingUsdPerMillion).toBeUndefined();
  });

  it('returns Cheapest / high when trusted telemetry confirms a high cache hit', () => {
    const result = computeRecommendation(
      facts({
        provider: 'anthropic',
        telemetry: { cacheHitRate: 0.7, sampleSize: TELEMETRY_MIN_SAMPLE + 5 },
      }),
    );
    expect(result.profile).toBe(1);
    expect(result.confidence).toBe('high');
    expect(result.cacheHitRate).toBe(0.7);
  });

  it('returns Cheapest / medium when telemetry is below the trusted sample threshold', () => {
    const result = computeRecommendation(
      facts({
        provider: 'anthropic',
        telemetry: { cacheHitRate: 0.7, sampleSize: TELEMETRY_MIN_SAMPLE - 1 },
      }),
    );
    expect(result.profile).toBe(1);
    expect(result.confidence).toBe('medium');
  });

  it('returns Balanced / medium when trusted telemetry shows a low observed cache hit', () => {
    const result = computeRecommendation(
      facts({
        provider: 'anthropic',
        telemetry: { cacheHitRate: 0.1, sampleSize: TELEMETRY_MIN_SAMPLE },
      }),
    );
    expect(result.profile).toBe(2);
    expect(result.confidence).toBe('medium');
    expect(result.reason).toMatch(/observed cache-hit rate/i);
    expect(result.cacheHitRate).toBe(0.1);
  });

  it('ignores a low observed cache hit when the sample is below the trusted threshold', () => {
    const result = computeRecommendation(
      facts({
        provider: 'anthropic',
        telemetry: { cacheHitRate: 0.05, sampleSize: TELEMETRY_MIN_SAMPLE - 1 },
      }),
    );
    expect(result.profile).toBe(1);
    expect(result.confidence).toBe('medium');
  });

  it('treats a zero input price as missing pricing signal', () => {
    const result = computeRecommendation(
      facts({
        provider: 'anthropic',
        cachePricingSignal: { cacheReadPrice: 0, inputPrice: 0, supplied: false },
      }),
    );
    expect(result.profile).toBe(2);
    expect(result.confidence).toBe('medium');
  });

  it('treats a zero cache-read price as not supplied', () => {
    const result = computeRecommendation(
      facts({
        provider: 'anthropic',
        cachePricingSignal: { cacheReadPrice: 0, inputPrice: 3, supplied: false },
      }),
    );
    expect(result.profile).toBe(2);
    expect(result.confidence).toBe('medium');
  });

  it('clamps a telemetry cacheHitRate above 1 and ignores negative sampleSize', () => {
    const result = computeRecommendation(
      facts({
        provider: 'anthropic',
        telemetry: { cacheHitRate: 1.5, sampleSize: -10 },
      }),
    );
    expect(result.profile).toBe(1);
    expect(result.confidence).toBe('medium');
    expect(result.cacheHitRate).toBe(1);
  });

  it('ignores non-finite telemetry cacheHitRate', () => {
    const result = computeRecommendation(
      facts({
        provider: 'anthropic',
        telemetry: { cacheHitRate: Number.NaN, sampleSize: TELEMETRY_MIN_SAMPLE + 5 },
      }),
    );
    expect(result.profile).toBe(1);
    expect(result.confidence).toBe('medium');
    expect(result.cacheHitRate).toBeUndefined();
  });

  it('computes estimatedSavingUsdPerMillion as cacheHitRate * (inputPrice − cacheReadPrice) per million tokens', () => {
    const result = computeRecommendation(
      facts({
        provider: 'anthropic',
        cachePricingSignal: { cacheReadPrice: 0.3, inputPrice: 3, supplied: true },
        telemetry: { cacheHitRate: 0.7, sampleSize: TELEMETRY_MIN_SAMPLE + 5 },
      }),
    );
    expect(result.estimatedSavingUsdPerMillion).toBeCloseTo(0.7 * (3 - 0.3), 6);
  });

  it('omits estimatedSavingUsdPerMillion when the price spread is non-positive', () => {
    const result = computeRecommendation(
      facts({
        provider: 'anthropic',
        cachePricingSignal: { cacheReadPrice: 3, inputPrice: 3, supplied: true },
        telemetry: { cacheHitRate: 0.9, sampleSize: TELEMETRY_MIN_SAMPLE + 5 },
      }),
    );
    expect(result.estimatedSavingUsdPerMillion).toBeUndefined();
  });
});

describe('recommendRoutingProfile — catalogue facts and input validation', () => {
  it('uses current catalogue facts for an Anthropic model', () => {
    const result = recommendRoutingProfile({
      provider: 'anthropic',
      model: 'example/model-1',
      catalogueFacts: {
        cacheCapable: true,
        cachePricingSignal: { cacheReadPrice: 0.3, inputPrice: 3, supplied: true },
      },
    });
    expect(result.profile).toBe(1);
    expect(result.confidence).toBe('medium');
  });

  it('resolves Ollama to Balanced / low', () => {
    const result = recommendRoutingProfile({
      provider: 'ollama',
      model: 'codellama:34b',
    });
    expect(result.profile).toBe(2);
    expect(result.confidence).toBe('low');
  });

  it('resolves OpenRouter → Anthropic passthrough to Cheapest / medium without telemetry', () => {
    const result = recommendRoutingProfile({
      provider: 'openrouter',
      model: 'anthropic/example/model-1',
      catalogueFacts: {
        cacheCapable: true,
        cachePricingSignal: { cacheReadPrice: 0.3, inputPrice: 3, supplied: true },
      },
    });
    expect(result.profile).toBe(1);
    expect(result.confidence).toBe('medium');
  });

  it('falls back to Balanced / low for an unknown provider', () => {
    const result = recommendRoutingProfile({
      provider: 'unknown-vendor',
      model: 'mystery',
    });
    expect(result.profile).toBe(2);
    expect(result.confidence).toBe('low');
  });

  it('treats empty provider/model inputs as Balanced / low', () => {
    expect(recommendRoutingProfile({ provider: '', model: '' }).confidence).toBe('low');
  });

  it('keeps high when trusted telemetry confirms a high cache hit for Anthropic', () => {
    const result = recommendRoutingProfile({
      provider: 'anthropic',
      model: 'example/model-1',
      catalogueFacts: {
        cacheCapable: true,
        cachePricingSignal: { cacheReadPrice: 0.3, inputPrice: 3, supplied: true },
      },
      telemetry: { cacheHitRate: 0.7, sampleSize: TELEMETRY_MIN_SAMPLE + 5 },
    });
    expect(result.profile).toBe(1);
    expect(result.confidence).toBe('high');
    expect(result.cacheHitRate).toBe(0.7);
  });

  it('demotes to Balanced / medium when trusted telemetry shows a low cache hit', () => {
    const result = recommendRoutingProfile({
      provider: 'anthropic',
      model: 'example/model-1',
      catalogueFacts: {
        cacheCapable: true,
        cachePricingSignal: { cacheReadPrice: 0.3, inputPrice: 3, supplied: true },
      },
      telemetry: { cacheHitRate: 0.1, sampleSize: TELEMETRY_MIN_SAMPLE },
    });
    expect(result.profile).toBe(2);
    expect(result.confidence).toBe('medium');
    expect(result.cacheHitRate).toBe(0.1);
  });

  it('keeps medium when the sample is below the trusted threshold even with a low observed cache hit', () => {
    const result = recommendRoutingProfile({
      provider: 'anthropic',
      model: 'example/model-1',
      catalogueFacts: {
        cacheCapable: true,
        cachePricingSignal: { cacheReadPrice: 0.3, inputPrice: 3, supplied: true },
      },
      telemetry: { cacheHitRate: 0.05, sampleSize: TELEMETRY_MIN_SAMPLE - 1 },
    });
    expect(result.profile).toBe(1);
    expect(result.confidence).toBe('medium');
  });

  it('keeps OpenAI example/model-17 at Balanced / medium (cache-read 50% of input)', () => {
    const result = recommendRoutingProfile({
      provider: 'openai',
      model: 'example/model-17',
      catalogueFacts: {
        cacheCapable: true,
        cachePricingSignal: { cacheReadPrice: 1.25, inputPrice: 2.5, supplied: true },
      },
      telemetry: { cacheHitRate: 0.9, sampleSize: 30 },
    });
    expect(result.profile).toBe(2);
    expect(result.confidence).toBe('medium');
  });

  it('uses the specific OpenAI example/model-18 cache pricing when that model is named (ratio 25%)', () => {
    const result = recommendRoutingProfile({
      provider: 'openai',
      model: 'example/model-18',
      catalogueFacts: {
        cacheCapable: true,
        cachePricingSignal: { cacheReadPrice: 0.75, inputPrice: 3, supplied: true },
      },
    });
    expect(result.profile).toBe(1);
    expect(result.confidence).toBe('medium');
  });

  it('handles an unknown OpenRouter model safely (unknown → Balanced / low)', () => {
    const result = recommendRoutingProfile({
      provider: 'openrouter',
      model: 'some-vendor/some-model',
    });
    expect(result.profile).toBe(2);
    expect(result.confidence).toBe('low');
  });

  it('handles an OpenRouter passthrough of a non-cache model (unknown → Balanced / low)', () => {
    const result = recommendRoutingProfile({
      provider: 'openrouter',
      model: 'ollama/llama3.3',
    });
    expect(result.profile).toBe(2);
    expect(result.confidence).toBe('low');
  });

  it('does not borrow cache facts for an unknown model id', () => {
    const result = recommendRoutingProfile({
      provider: 'anthropic',
      model: 'example/model-19',
    });
    expect(result.profile).toBe(2);
    expect(result.confidence).toBe('low');
  });
});

describe('isRecommendationWorthSurfacing', () => {
  it('returns false for the Balanced default', () => {
    expect(isRecommendationWorthSurfacing({ profile: 2, reason: 'x', confidence: 'low' })).toBe(
      false,
    );
  });

  it('returns true when a non-Balanced profile is recommended', () => {
    expect(isRecommendationWorthSurfacing({ profile: 1, reason: 'x', confidence: 'high' })).toBe(
      true,
    );
  });
});

describe('isRoutingProfilePosition', () => {
  it('accepts the valid positions 0..4', () => {
    for (const v of [0, 1, 2, 3, 4]) {
      expect(isRoutingProfilePosition(v)).toBe(true);
    }
  });

  it('rejects out-of-range and non-integer values', () => {
    expect(isRoutingProfilePosition(-1)).toBe(false);
    expect(isRoutingProfilePosition(5)).toBe(false);
    expect(isRoutingProfilePosition(1.5)).toBe(false);
    expect(isRoutingProfilePosition('1')).toBe(false);
    expect(isRoutingProfilePosition(null)).toBe(false);
    expect(isRoutingProfilePosition(undefined)).toBe(false);
  });
});

describe('exposed thresholds are stable', () => {
  it('CACHE_RATIO_THRESHOLD matches the ADR-0136 guard of 30%', () => {
    expect(CACHE_RATIO_THRESHOLD).toBe(0.3);
  });

  it('LOW_CACHE_HIT_THRESHOLD is below CACHE_RATIO_THRESHOLD', () => {
    expect(LOW_CACHE_HIT_THRESHOLD).toBeLessThan(CACHE_RATIO_THRESHOLD);
  });

  it('TELEMETRY_MIN_SAMPLE is at least 20', () => {
    expect(TELEMETRY_MIN_SAMPLE).toBeGreaterThanOrEqual(20);
  });
});
