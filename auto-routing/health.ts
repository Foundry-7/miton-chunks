import type {
  ModelProfile,
  ModelHealth,
  ModelHealthTier,
  ModelHealthBreakdown,
  HealthDailySummary,
} from './shared-types';

const MAX_LATENCY_MS = 10_000;
const MIN_SAMPLE_SIZE = 5;
const ROLLING_WINDOW_DAYS = 7;

/**
 * Compute a 0–100 health score for a model based on recent telemetry.
 *
 * Score formula (ADR-0023):
 *   healthScore = (successRate × 50) + (stallFree × 20) + (speed × 20) + (freshness × 10)
 *
 * Each component is normalised to 0–1 before weighting.
 *
 * ADR-0024: When the model's telemetry includes `fusionCallCount > 0`,
 * a `fusionCost` component is included as a warning signal (weight 0).
 */
export interface ComputeHealthOptions {
  /** If true, ignore errors and stalls observed while host network was offline. Default true. */
  readonly exemptOffline?: boolean;
}

export function computeHealth(profile: ModelProfile, options?: ComputeHealthOptions): ModelHealth {
  const { telemetry } = profile;
  if (!telemetry) {
    return {
      model: profile.model,
      provider: profile.provider,
      score: 0,
      tier: 'unknown',
      breakdown: { successRate: 0, stallFree: 0, speed: 0, freshness: 0 },
      sampleSize: 0,
      lastUpdated: new Date().toISOString(),
    };
  }
  const sampleSize = telemetry.calls;

  if (sampleSize < MIN_SAMPLE_SIZE) {
    return {
      model: profile.model,
      provider: profile.provider,
      score: 0,
      tier: 'unknown',
      breakdown: { successRate: 0, stallFree: 0, speed: 0, freshness: 0 },
      sampleSize,
      lastUpdated: telemetry.lastUpdated,
    };
  }

  const exemptOffline = options?.exemptOffline ?? true;
  const effectiveErrors = exemptOffline
    ? Math.max(0, telemetry.errors - (telemetry.offlineErrors ?? 0))
    : telemetry.errors;
  const effectiveStalls = exemptOffline
    ? Math.max(0, (telemetry.stalls ?? 0) - (telemetry.offlineStalls ?? 0))
    : (telemetry.stalls ?? 0);

  // Success rate: 0–1
  const successRate = 1 - effectiveErrors / sampleSize;

  // Stall-free rate: 0–1
  const stallFree = 1 - effectiveStalls / sampleSize;

  // Speed score: 0–1 (normalised against MAX_LATENCY_MS)
  const speed = Math.max(0, 1 - telemetry.avgLatencyMs / MAX_LATENCY_MS);

  // Freshness: 1 if called within 1h, 0.5 if within 24h, 0 if stale.
  const lastCallAge = Date.now() - new Date(telemetry.lastUpdated).getTime();
  const oneHour = 3_600_000;
  const oneDay = 86_400_000;
  let freshness: number;
  if (lastCallAge < oneHour) {
    freshness = 1;
  } else if (lastCallAge < oneDay) {
    freshness = 0.5;
  } else {
    freshness = 0;
  }

  const breakdown: ModelHealthBreakdown = {
    successRate: successRate * 50,
    stallFree: stallFree * 20,
    speed: speed * 20,
    freshness: freshness * 10,
    fusionCost:
      telemetry.fusionCallCount !== undefined && telemetry.fusionCallCount > 0
        ? telemetry.fusionAvgCost !== undefined
          ? Math.min(1, telemetry.fusionAvgCost / 0.5)
          : 0
        : undefined,
  };

  const score = Math.round(
    breakdown.successRate + breakdown.stallFree + breakdown.speed + breakdown.freshness,
  );

  return {
    model: profile.model,
    provider: profile.provider,
    score,
    tier: healthTier(score),
    breakdown,
    sampleSize,
    lastUpdated: telemetry.lastUpdated,
  };
}

/**
 * Map a 0–100 score to a health tier.
 */
export function healthTier(score: number): ModelHealthTier {
  if (score >= 80) return 'healthy';
  if (score >= 50) return 'degraded';
  return 'unreliable';
}

/**
 * Compute health from persisted daily summaries (ADR-0023).
 * Useful for models that haven't been called this session but have
 * historical data on disk.
 */
export function computeHealthFromSummaries(
  model: string,
  provider: string,
  summaries: HealthDailySummary[],
): ModelHealth | null {
  const now = new Date();
  const cutoff = new Date(now.getTime() - ROLLING_WINDOW_DAYS * 86_400_000);
  const cutoffStr = cutoff.toISOString().slice(0, 10);

  const relevant = summaries.filter(
    (s) => s.model === model && s.provider === provider && s.date >= cutoffStr,
  );

  if (relevant.length === 0) return null;

  let totalCalls = 0;
  let totalErrors = 0;
  let totalStalls = 0;
  let weightedLatency = 0;
  let lastUpdated = '';

  for (const s of relevant) {
    totalCalls += s.calls;
    totalErrors += s.errors;
    totalStalls += s.stalls;
    weightedLatency += s.avgLatencyMs * s.calls;
    if (s.date > lastUpdated) lastUpdated = s.date;
  }

  if (totalCalls === 0) return null;

  const avgLatencyMs = Math.round(weightedLatency / totalCalls);

  // Build a synthetic ModelProfile with the aggregated telemetry.
  const syntheticProfile: ModelProfile = {
    model,
    provider,
    displayName: model,
    providerType: 'openai',
    releaseDate: '',
    contextWindow: 0,
    maxOutput: 0,
    capabilities: {
      contextWindow: 0,
      maxOutput: 0,
      supportsTools: false,
      supportsImages: false,
      supportsThinking: false,
      supportsPromptCache: false,
      supportsJsonMode: false,
    },
    strengths: [],
    summary: '',
    qualityScores: { code: 0, reasoning: 0, speed: 0, instructionFollowing: 0 },
    qualitySources: {
      code: { userDelta: 0 },
      reasoning: { userDelta: 0 },
      speed: { userDelta: 0 },
      instructionFollowing: { userDelta: 0 },
    },
    cost: {
      costPerMillionInput: 0,
      costPerMillionOutput: 0,
      costPerMillionCacheRead: 0,
      costPerMillionCacheWrite: 0,
    },
    isLocal: false,
    isAvailable: true,
    freeTier: false,
    lastUpdated: `${lastUpdated}T00:00:00.000Z`,
    telemetry: {
      avgLatencyMs,
      avgTokensPerSecond: 0,
      calls: totalCalls,
      errors: totalErrors,
      stalls: totalStalls,
      lastUpdated: `${lastUpdated}T00:00:00.000Z`,
    },
  };

  return computeHealth(syntheticProfile);
}
