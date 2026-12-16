import { describe, it, expect } from 'vitest';
import {
  computeSessionMix,
  computeAdaptiveShift,
  effectiveCostPerMillion,
  effectiveCostPerMillionForProfile,
  shouldAdaptiveDownshift,
  COLD_START_THRESHOLD,
  CACHE_HIT_THRESHOLD,
  OUTPUT_BIAS_THRESHOLD,
  MAX_WEIGHT_DELTA,
  ADAPTIVE_DOWNSHIFT_RATIO,
} from './adaptive';
import type {
  CostProfile,
  ModelProfile,
  RoutingProfile,
  SessionMixSnapshot,
  SessionUsageMix,
} from './shared-types';

function makeProfile(overrides: Partial<ModelProfile> = {}): ModelProfile {
  return {
    model: 'example/model-1',
    provider: 'anthropic',
    displayName: 'Claude Sonnet 4',
    providerType: 'anthropic',
    releaseDate: '2025-06-01',
    contextWindow: 200_000,
    maxOutput: 64_000,
    capabilities: {
      contextWindow: 200_000,
      maxOutput: 64_000,
      supportsTools: true,
      supportsImages: true,
      supportsThinking: true,
      supportsPromptCache: true,
      supportsJsonMode: false,
    },
    strengths: [],
    summary: '',
    qualityScores: { code: 9, reasoning: 8, speed: 7, instructionFollowing: 8 },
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
      lastUpdated: '2025-06-01T00:00:00.000Z',
    },
    cost: {
      costPerMillionInput: 3,
      costPerMillionOutput: 15,
      costPerMillionCacheRead: 0.3,
      costPerMillionCacheWrite: 3.75,
    },
    isLocal: false,
    isAvailable: true,
    freeTier: false,
    lastUpdated: '2025-06-01T00:00:00.000Z',
    ...overrides,
  };
}

const balancedProfile: RoutingProfile = {
  position: 2,
  label: 'Balanced',
  weightQuality: 0.5,
  weightCost: 0.3,
  weightSpeed: 0.2,
  preferLocal: false,
  preferReasoning: false,
};

const cheapProfile: RoutingProfile = {
  position: 1,
  label: 'Cheapest',
  weightQuality: 0.3,
  weightCost: 0.5,
  weightSpeed: 0.2,
  preferLocal: true,
  preferReasoning: false,
};

describe('adaptive — computeSessionMix', () => {
  it('returns zero ratios for empty usage', () => {
    const mix = computeSessionMix({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      sampleSize: 0,
    });
    expect(mix.cacheHitRatio).toBe(0);
    expect(mix.inputOutputRatio).toBe(0);
    expect(mix.totalInputTokens).toBe(0);
    expect(mix.totalOutputTokens).toBe(0);
  });

  it('computes cacheHitRatio from miss + cache read + cache write', () => {
    const mix = computeSessionMix({
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 900,
      cacheWriteTokens: 200,
      sampleSize: 4,
    });
    expect(mix.cacheHitRatio).toBeCloseTo(900 / 1200, 5);
    expect(mix.inputOutputRatio).toBeCloseTo(1 / 3, 5);
    expect(mix.totalCacheWriteTokens).toBe(200);
    expect(mix.sampleSize).toBe(4);
  });

  it('clamps negative inputs to zero', () => {
    const mix = computeSessionMix({
      inputTokens: -50,
      outputTokens: 100,
      cacheReadTokens: -1,
      cacheWriteTokens: 5,
      sampleSize: 2,
    });
    expect(mix.totalInputTokens).toBe(0);
    expect(mix.totalCacheReadTokens).toBe(0);
    expect(mix.totalOutputTokens).toBe(100);
  });

  it('never returns NaN for ratios', () => {
    const mix = computeSessionMix({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      sampleSize: 7,
    });
    expect(Number.isNaN(mix.cacheHitRatio)).toBe(false);
    expect(Number.isNaN(mix.inputOutputRatio)).toBe(false);
  });
});

describe('adaptive — computeAdaptiveShift', () => {
  const baseline = computeSessionMix({
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    sampleSize: COLD_START_THRESHOLD,
  });

  it('returns null when sample size is below threshold', () => {
    const mix = computeSessionMix({
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 700,
      cacheWriteTokens: 100,
      sampleSize: COLD_START_THRESHOLD - 1,
    });
    expect(computeAdaptiveShift(mix, balancedProfile)).toBeNull();
  });

  it('returns no shift when neither threshold is crossed', () => {
    const shift = computeAdaptiveShift(baseline, balancedProfile);
    expect(shift).not.toBeNull();
    expect(shift?.deltaCost).toBe(0);
    expect(shift?.deltaSpeed).toBe(0);
    expect(shift?.reason).toBe('');
  });

  it('applies positive cost shift when cache-hit ratio is high', () => {
    const mix = computeSessionMix({
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 900,
      cacheWriteTokens: 100,
      sampleSize: 12,
    });
    expect(mix.cacheHitRatio).toBeGreaterThanOrEqual(CACHE_HIT_THRESHOLD);
    const shift = computeAdaptiveShift(mix, balancedProfile);
    expect(shift).not.toBeNull();
    expect(shift!.deltaCost).toBeGreaterThan(0);
    expect(shift!.deltaCost).toBeLessThanOrEqual(MAX_WEIGHT_DELTA);
    expect(shift!.reason).toContain('cache-read');
  });

  it('applies positive cost + negative speed shift when output-heavy', () => {
    const mix = computeSessionMix({
      inputTokens: 100,
      outputTokens: 900,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      sampleSize: 14,
    });
    expect(mix.inputOutputRatio).toBeGreaterThanOrEqual(OUTPUT_BIAS_THRESHOLD);
    const shift = computeAdaptiveShift(mix, balancedProfile);
    expect(shift).not.toBeNull();
    expect(shift!.deltaCost).toBeGreaterThan(0);
    expect(shift!.deltaSpeed).toBeLessThan(0);
    expect(shift!.reason).toContain('output-heavy');
  });

  it('combines both signals when both thresholds are crossed', () => {
    const mix = computeSessionMix({
      inputTokens: 100,
      outputTokens: 900,
      cacheReadTokens: 500,
      cacheWriteTokens: 50,
      sampleSize: 20,
    });
    const shift = computeAdaptiveShift(mix, balancedProfile);
    expect(shift).not.toBeNull();
    expect(shift!.deltaCost).toBeGreaterThan(0);
    expect(shift!.reason).toContain('cache-read');
    expect(shift!.reason).toContain('output-heavy');
  });

  it('clamps delta magnitudes to MAX_WEIGHT_DELTA', () => {
    // Construct a mix whose ratios are pathological to push the sum
    // way past the cap; verify the per-delta clamp holds.
    const mix = computeSessionMix({
      inputTokens: 0,
      outputTokens: 1000,
      cacheReadTokens: 1000,
      cacheWriteTokens: 0,
      sampleSize: 30,
    });
    const shift = computeAdaptiveShift(mix, balancedProfile);
    expect(shift).not.toBeNull();
    expect(Math.abs(shift!.deltaCost)).toBeLessThanOrEqual(MAX_WEIGHT_DELTA);
    expect(Math.abs(shift!.deltaSpeed)).toBeLessThanOrEqual(MAX_WEIGHT_DELTA);
  });

  it('does not depend on the static profile shape', () => {
    const mix = computeSessionMix({
      inputTokens: 100,
      outputTokens: 900,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      sampleSize: 12,
    });
    const a = computeAdaptiveShift(mix, balancedProfile);
    const b = computeAdaptiveShift(mix, cheapProfile);
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(a!.deltaCost).toBe(b!.deltaCost);
    expect(a!.deltaSpeed).toBe(b!.deltaSpeed);
  });
});

describe('adaptive — effectiveCostPerMillion', () => {
  const anthropicCost: CostProfile = {
    costPerMillionInput: 3,
    costPerMillionOutput: 15,
    costPerMillionCacheRead: 0.3,
    costPerMillionCacheWrite: 3.75,
  };
  const openrouterCost: CostProfile = {
    costPerMillionInput: 5,
    costPerMillionOutput: 15,
    costPerMillionCacheRead: 0.5,
    costPerMillionCacheWrite: 5,
  };

  it('falls back to headline pricing on empty mix', () => {
    const mix = computeSessionMix({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      sampleSize: 0,
    });
    const result = effectiveCostPerMillion(anthropicCost, mix);
    expect(result.totalUsdPerMillion).toBe(
      anthropicCost.costPerMillionInput + anthropicCost.costPerMillionOutput,
    );
    expect(result.inputShare).toBe(1);
  });

  it('produces strictly lower cost for cache-heavy session', () => {
    const cacheMix: SessionUsageMix = computeSessionMix({
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 5000,
      cacheWriteTokens: 100,
      sampleSize: 20,
    });
    const cheap = effectiveCostPerMillion(anthropicCost, cacheMix);
    // Pure-input mix: same denominator, no cache share.
    const inputOnly: SessionUsageMix = computeSessionMix({
      inputTokens: 5100,
      outputTokens: 50,
      cacheReadTokens: 0,
      cacheWriteTokens: 100,
      sampleSize: 20,
    });
    const expensive = effectiveCostPerMillion(anthropicCost, inputOnly);
    expect(cheap.totalUsdPerMillion).toBeLessThan(expensive.totalUsdPerMillion);
  });

  it('shares sum to 1.0 (within rounding)', () => {
    const mix = computeSessionMix({
      inputTokens: 100,
      outputTokens: 200,
      cacheReadTokens: 300,
      cacheWriteTokens: 400,
      sampleSize: 10,
    });
    const result = effectiveCostPerMillion(anthropicCost, mix);
    const sum =
      result.inputShare + result.outputShare + result.cacheReadShare + result.cacheWriteShare;
    expect(sum).toBeCloseTo(1, 9);
  });

  it('flips model ranking for a cache-heavy session', () => {
    const cacheMix: SessionUsageMix = computeSessionMix({
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 5000,
      cacheWriteTokens: 100,
      sampleSize: 20,
    });
    const anthropic = effectiveCostPerMillion(anthropicCost, cacheMix);
    const openrouter = effectiveCostPerMillion(openrouterCost, cacheMix);
    // Anthropic cache read ($0.30) is cheaper than OpenRouter ($0.50);
    // with cache-heavy share, Anthropic should now be cheaper overall.
    expect(anthropic.totalUsdPerMillion).toBeLessThan(openrouter.totalUsdPerMillion);
  });

  it('effectiveCostPerMillionForProfile wraps the per-model call', () => {
    const profile = makeProfile();
    const mix: SessionUsageMix = computeSessionMix({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      sampleSize: 0,
    });
    expect(effectiveCostPerMillionForProfile(profile, mix)).toBe(
      profile.cost.costPerMillionInput + profile.cost.costPerMillionOutput,
    );
  });
});

describe('adaptive — shouldAdaptiveDownshift', () => {
  function snapshot(effective: number, median: number, sampleSize = 12): SessionMixSnapshot {
    return {
      mix: computeSessionMix({
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        sampleSize,
      }),
      effectiveUsdPerMillion: effective,
      categoryMedianUsdPerMillion: median,
    };
  }

  it('returns null when within ADAPTIVE_DOWNSHIFT_RATIO of median', () => {
    expect(shouldAdaptiveDownshift(snapshot(12, 10), 2)).toBeNull();
    // Exactly at the ratio — not strictly over.
    expect(shouldAdaptiveDownshift(snapshot(12, 10), 2)).toBeNull();
  });

  it('fires when effective is > 1.2× median', () => {
    const decision = shouldAdaptiveDownshift(snapshot(13, 10), 2);
    expect(decision).not.toBeNull();
    expect(decision!.downshift).toBe(true);
    expect(decision!.overagePercent).toBeGreaterThanOrEqual(20);
    expect(decision!.reason).toContain('30%'); // 13/10 = 1.3 → 30% over
  });

  it('never downshifts below Free (position 0)', () => {
    expect(shouldAdaptiveDownshift(snapshot(20, 10), 0)).toBeNull();
  });

  it('returns null when median is unknown', () => {
    expect(shouldAdaptiveDownshift(snapshot(20, 0), 2)).toBeNull();
  });

  it('returns null when sample size is below threshold', () => {
    expect(shouldAdaptiveDownshift(snapshot(20, 10, 5), 2)).toBeNull();
  });

  it('uses the configured ratio constant', () => {
    expect(ADAPTIVE_DOWNSHIFT_RATIO).toBe(1.2);
  });
});
