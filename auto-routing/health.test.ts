import { describe, it, expect } from 'vitest';
import { computeHealth, healthTier, computeHealthFromSummaries } from './health';
import type { ModelProfile, HealthDailySummary } from './shared-types';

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
    cost: {
      costPerMillionInput: 3,
      costPerMillionOutput: 15,
      costPerMillionCacheRead: 0.3,
      costPerMillionCacheWrite: 3.75,
    },
    isLocal: false,
    isAvailable: true,
    freeTier: false,
    lastUpdated: new Date().toISOString(),
    telemetry: {
      avgLatencyMs: 1500,
      avgTokensPerSecond: 80,
      calls: 20,
      errors: 1,
      stalls: 0,
      lastUpdated: new Date().toISOString(),
    },
    ...overrides,
  };
}

describe('healthTier', () => {
  it('should return healthy for scores >= 80', () => {
    expect(healthTier(80)).toBe('healthy');
    expect(healthTier(100)).toBe('healthy');
  });

  it('should return degraded for scores 50–79', () => {
    expect(healthTier(50)).toBe('degraded');
    expect(healthTier(79)).toBe('degraded');
  });

  it('should return unreliable for scores 0–49', () => {
    expect(healthTier(0)).toBe('unreliable');
    expect(healthTier(49)).toBe('unreliable');
  });
});

describe('computeHealth', () => {
  it('should return unknown tier for insufficient sample size', () => {
    const profile = makeProfile({
      telemetry: {
        avgLatencyMs: 0,
        avgTokensPerSecond: 0,
        calls: 3,
        errors: 0,
        stalls: 0,
        lastUpdated: new Date().toISOString(),
      },
    });
    const health = computeHealth(profile);
    expect(health.tier).toBe('unknown');
    expect(health.score).toBe(0);
    expect(health.sampleSize).toBe(3);
  });

  it('should compute a healthy score for a good model', () => {
    const profile = makeProfile({
      telemetry: {
        avgLatencyMs: 1000,
        avgTokensPerSecond: 100,
        calls: 50,
        errors: 0,
        stalls: 0,
        lastUpdated: new Date().toISOString(),
      },
    });
    const health = computeHealth(profile);
    expect(health.tier).toBe('healthy');
    expect(health.score).toBeGreaterThanOrEqual(80);
  });

  it('should penalise errors in the success rate component', () => {
    const cleanProfile = makeProfile({
      telemetry: {
        avgLatencyMs: 1000,
        avgTokensPerSecond: 80,
        calls: 20,
        errors: 0,
        stalls: 0,
        lastUpdated: new Date().toISOString(),
      },
    });
    const errorProfile = makeProfile({
      telemetry: {
        avgLatencyMs: 1000,
        avgTokensPerSecond: 80,
        calls: 20,
        errors: 10,
        stalls: 0,
        lastUpdated: new Date().toISOString(),
      },
    });

    const cleanHealth = computeHealth(cleanProfile);
    const errorHealth = computeHealth(errorProfile);
    expect(errorHealth.score).toBeLessThan(cleanHealth.score);
    expect(errorHealth.breakdown.successRate).toBeLessThan(cleanHealth.breakdown.successRate);
  });

  it('should penalise stalls in the stall-free component', () => {
    const cleanProfile = makeProfile({
      telemetry: {
        avgLatencyMs: 1000,
        avgTokensPerSecond: 80,
        calls: 20,
        errors: 0,
        stalls: 0,
        lastUpdated: new Date().toISOString(),
      },
    });
    const stalledProfile = makeProfile({
      telemetry: {
        avgLatencyMs: 1000,
        avgTokensPerSecond: 80,
        calls: 20,
        errors: 0,
        stalls: 5,
        lastUpdated: new Date().toISOString(),
      },
    });

    const cleanHealth = computeHealth(cleanProfile);
    const stalledHealth = computeHealth(stalledProfile);
    expect(stalledHealth.score).toBeLessThan(cleanHealth.score);
    expect(stalledHealth.breakdown.stallFree).toBeLessThan(cleanHealth.breakdown.stallFree);
  });

  it('should penalise high latency in the speed component', () => {
    const fastProfile = makeProfile({
      telemetry: {
        avgLatencyMs: 500,
        avgTokensPerSecond: 100,
        calls: 20,
        errors: 0,
        stalls: 0,
        lastUpdated: new Date().toISOString(),
      },
    });
    const slowProfile = makeProfile({
      telemetry: {
        avgLatencyMs: 8000,
        avgTokensPerSecond: 10,
        calls: 20,
        errors: 0,
        stalls: 0,
        lastUpdated: new Date().toISOString(),
      },
    });

    const fastHealth = computeHealth(fastProfile);
    const slowHealth = computeHealth(slowProfile);
    expect(fastHealth.score).toBeGreaterThan(slowHealth.score);
    expect(fastHealth.breakdown.speed).toBeGreaterThan(slowHealth.breakdown.speed);
  });

  it('should give full freshness for recent calls and zero for stale', () => {
    const recentProfile = makeProfile({
      telemetry: {
        avgLatencyMs: 1000,
        avgTokensPerSecond: 80,
        calls: 20,
        errors: 0,
        stalls: 0,
        lastUpdated: new Date().toISOString(),
      },
    });
    const staleProfile = makeProfile({
      telemetry: {
        avgLatencyMs: 1000,
        avgTokensPerSecond: 80,
        calls: 20,
        errors: 0,
        stalls: 0,
        lastUpdated: new Date(Date.now() - 2 * 86_400_000).toISOString(), // 2 days ago
      },
    });

    const recentHealth = computeHealth(recentProfile);
    const staleHealth = computeHealth(staleProfile);
    expect(recentHealth.breakdown.freshness).toBe(10);
    expect(staleHealth.breakdown.freshness).toBe(0);
    expect(recentHealth.score).toBeGreaterThan(staleHealth.score);
  });

  it('should produce a score between 0 and 100', () => {
    const profile = makeProfile({
      telemetry: {
        avgLatencyMs: 5000,
        avgTokensPerSecond: 30,
        calls: 20,
        errors: 8,
        stalls: 3,
        lastUpdated: new Date().toISOString(),
      },
    });
    const health = computeHealth(profile);
    expect(health.score).toBeGreaterThanOrEqual(0);
    expect(health.score).toBeLessThanOrEqual(100);
  });
});

describe('computeHealthFromSummaries', () => {
  it('should return null for no matching summaries', () => {
    const result = computeHealthFromSummaries('unknown-model', 'unknown-provider', []);
    expect(result).toBeNull();
  });

  it('should compute health from daily summaries', () => {
    const today = new Date().toISOString().slice(0, 10);
    const summaries: HealthDailySummary[] = [
      {
        date: today,
        model: 'example/model-1',
        provider: 'anthropic',
        calls: 20,
        errors: 1,
        stalls: 0,
        avgLatencyMs: 1200,
        avgTps: 85,
      },
    ];
    const result = computeHealthFromSummaries('example/model-1', 'anthropic', summaries);
    expect(result).not.toBeNull();
    expect(result!.sampleSize).toBe(20);
    expect(result!.tier).not.toBe('unknown');
  });

  it('should return null for summaries outside the 7-day window', () => {
    const oldDate = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
    const summaries: HealthDailySummary[] = [
      {
        date: oldDate,
        model: 'example/model-1',
        provider: 'anthropic',
        calls: 20,
        errors: 0,
        stalls: 0,
        avgLatencyMs: 1200,
        avgTps: 85,
      },
    ];
    const result = computeHealthFromSummaries('example/model-1', 'anthropic', summaries);
    expect(result).toBeNull();
  });

  it('should aggregate multiple days of summaries', () => {
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const summaries: HealthDailySummary[] = [
      {
        date: yesterday,
        model: 'example/model-26',
        provider: 'openai',
        calls: 30,
        errors: 2,
        stalls: 1,
        avgLatencyMs: 2000,
        avgTps: 60,
      },
      {
        date: today,
        model: 'example/model-26',
        provider: 'openai',
        calls: 20,
        errors: 0,
        stalls: 0,
        avgLatencyMs: 1500,
        avgTps: 70,
      },
    ];
    const result = computeHealthFromSummaries('example/model-26', 'openai', summaries);
    expect(result).not.toBeNull();
    expect(result!.sampleSize).toBe(50);
  });

  it('exempts offline errors from degrading model health score', () => {
    // 20 calls, 5 errors, but 5 were while host network was offline
    const profileWithOfflineErrors = makeProfile({
      telemetry: {
        avgLatencyMs: 1500,
        avgTokensPerSecond: 80,
        calls: 20,
        errors: 5,
        stalls: 0,
        offlineErrors: 5,
        lastUpdated: new Date().toISOString(),
      },
    });

    const healthExempt = computeHealth(profileWithOfflineErrors, { exemptOffline: true });
    const healthNonExempt = computeHealth(profileWithOfflineErrors, { exemptOffline: false });

    // With offline exemption, effective errors is 0 (100% success rate)
    expect(healthExempt.breakdown.successRate).toBe(50);
    expect(healthExempt.tier).toBe('healthy');

    // Without offline exemption, 5 errors out of 20 = 75% success rate (37.5 points)
    expect(healthNonExempt.breakdown.successRate).toBe(37.5);
    expect(healthNonExempt.score).toBeLessThan(healthExempt.score);
  });
});
