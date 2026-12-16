import { describe, it, expect, beforeEach } from 'vitest';
import { RouteCache } from './routeCache';
import type { RouteCacheKey } from './routeCache';
import type {
  TaskCategory,
  RestrictionSet,
  ModelProfile,
  RoutingDecision,
  RoutingCapabilityDemand,
} from './shared-types';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeDecision(
  overrides: {
    model?: string;
    provider?: string;
    category?: TaskCategory;
    profile?: number;
  } = {},
): RoutingDecision {
  return {
    model: overrides.model ?? 'test-model',
    provider: overrides.provider ?? 'test-provider',
    reason: 'test',
    estimatedCostPerMillionTokens: 10,
    alternativeModels: [],
    category: (overrides.category ?? 'simple_chat') as TaskCategory,
    profile: overrides.profile ?? 2,
  };
}

function makeKey(overrides: Partial<RouteCacheKey> = {}): RouteCacheKey {
  return {
    category: 'simple_chat',
    profile: 2,
    restrictionsHash: 'abc123',
    candidateSetHash: 'def456',
    sessionId: 's1',
    ...overrides,
  };
}

function makeCandidates(count: number): ModelProfile[] {
  return Array.from({ length: count }, (_, i) => ({
    provider: 'p',
    model: `m${i}`,
    displayName: `M${i}`,
    providerType: 'anthropic' as const,
    releaseDate: '2026-01-01',
    contextWindow: 100_000,
    maxOutput: 10_000,
    capabilities: {
      contextWindow: 100_000,
      maxOutput: 10_000,
      supportsTools: true,
      supportsThinking: false,
      supportsImages: false,
      supportsJsonMode: false,
      supportsPromptCache: false,
    },
    cost: {
      costPerMillionInput: 1,
      costPerMillionOutput: 5,
      costPerMillionCacheRead: 0,
      costPerMillionCacheWrite: 0,
    },
    strengths: [],
    summary: '',
    qualityScores: { code: 5, reasoning: 5, speed: 5, instructionFollowing: 5 },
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
      lastUpdated: new Date(0).toISOString(),
    },
    isLocal: false,
    isAvailable: true,
    freeTier: false,
    lastUpdated: '2026-01-01',
  }));
}

function makeRestrictions(overrides: Partial<RestrictionSet> = {}): RestrictionSet {
  return { ...overrides };
}

// ---------------------------------------------------------------------------
// RouteCache
// ---------------------------------------------------------------------------

describe('RouteCache', () => {
  let cache: RouteCache;

  beforeEach(() => {
    cache = new RouteCache();
  });

  // ── Build key ───────────────────────────────────────────────────────────

  it('buildKey returns a structured key', () => {
    const key = RouteCache.buildKey({
      category: 'debugging',
      profile: 2,
      restrictions: makeRestrictions({ localOnly: true }),
      candidates: makeCandidates(2),
      sessionId: 's1',
    });

    expect(key.category).toBe('debugging');
    expect(key.profile).toBe(2);
    expect(key.restrictionsHash).toBeTypeOf('string');
    expect(key.candidateSetHash).toBeTypeOf('string');
    expect(key.sessionId).toBe('s1');
  });

  it('separates same-category prompts with different capability demand', () => {
    const demand: RoutingCapabilityDemand = {
      complexity: 'demanding',
      confidence: 0.8,
      preferred: ['reasoning', 'long_context'],
      required: [],
      signals: ['multi-step'],
    };
    const boilerplate = RouteCache.buildKey({
      category: 'code_generation',
      profile: 2,
      restrictions: {},
      candidates: makeCandidates(2),
      sessionId: 's1',
    });
    const demanding = RouteCache.buildKey({
      category: 'code_generation',
      profile: 2,
      restrictions: {},
      candidates: makeCandidates(2),
      sessionId: 's1',
      capabilityDemand: demand,
    });

    expect(demanding.capabilityDemandHash).not.toBe(boilerplate.capabilityDemandHash);
  });

  it('buildKey produces different hashes for different restrictions', () => {
    const k1 = RouteCache.buildKey({
      category: 'simple_chat',
      profile: 1,
      restrictions: makeRestrictions({ localOnly: true }),
      candidates: makeCandidates(1),
      sessionId: 's1',
    });
    const k2 = RouteCache.buildKey({
      category: 'simple_chat',
      profile: 1,
      restrictions: makeRestrictions({ freeOnly: true }),
      candidates: makeCandidates(1),
      sessionId: 's1',
    });
    expect(k1.restrictionsHash).not.toBe(k2.restrictionsHash);
  });

  // ── Insert / hit ────────────────────────────────────────────────────────

  it('get returns null on miss', () => {
    expect(cache.get(makeKey())).toBeNull();
  });

  it('set followed by get returns the decision', () => {
    const key = makeKey();
    const decision = makeDecision();
    cache.set(key, decision);
    expect(cache.get(key)).toEqual(decision);
  });

  it('get returns null after TTL expires', async () => {
    const key = makeKey();
    cache.set(key, makeDecision());

    // Fast-forward past TTL by manipulating the cache internals.
    // We can't use vi.advanceTimersByTime on the Map, so test this
    // by setting with an expired createdAt.
    const serialised = `${key.sessionId}|${key.category}|${key.profile}|${key.restrictionsHash}|${key.candidateSetHash}|${key.capabilityDemandHash ?? ''}`;
    const anyCache = cache as unknown as { store: Map<string, { createdAt: number }> };
    const entry = anyCache.store.get(serialised);
    if (entry) {
      entry.createdAt = Date.now() - 35_000; // 35s ago — past 30s TTL.
    }

    expect(cache.get(key)).toBeNull();
  });

  // ── Sliding TTL ─────────────────────────────────────────────────────────

  it('accessing a cached entry resets its TTL (sliding window)', () => {
    const key = makeKey();
    cache.set(key, makeDecision());

    const serialised = `${key.sessionId}|${key.category}|${key.profile}|${key.restrictionsHash}|${key.candidateSetHash}|${key.capabilityDemandHash ?? ''}`;
    const anyCache = cache as unknown as { store: Map<string, { createdAt: number }> };

    // Age it to 25s — still within TTL.
    const entry = anyCache.store.get(serialised);
    if (entry) {
      entry.createdAt = Date.now() - 25_000;
    }

    // Get should reset createdAt to now.
    const result = cache.get(key);
    expect(result).not.toBeNull();

    const entry2 = anyCache.store.get(serialised);
    expect(entry2).toBeDefined();
    expect(entry2!.createdAt).toBeGreaterThan(Date.now() - 1000);
  });

  // ── LRU eviction at 64 ──────────────────────────────────────────────────

  it('evicts LRU entry when cache exceeds MAX_SIZE (64)', () => {
    const keys: RouteCacheKey[] = [];
    for (let i = 0; i < 65; i++) {
      const key = makeKey({ sessionId: `s${i}` });
      keys.push(key);
      cache.set(key, makeDecision({ model: `m${i}` }));
    }

    expect(cache.size).toBe(64);

    // The oldest key (index 0) should be evicted.
    expect(cache.get(keys[0]!)).toBeNull();

    // The newest keys should still be present.
    expect(cache.get(keys[64]!)).not.toBeNull();
  });

  it('does not evict if updating an existing key', () => {
    const key = makeKey();
    cache.set(key, makeDecision({ model: 'first' }));
    cache.set(key, makeDecision({ model: 'second' }));

    expect(cache.size).toBe(1);
    expect(cache.get(key)?.model).toBe('second');
  });

  // ── Invalidation ────────────────────────────────────────────────────────

  it('invalidate removes entries matching the predicate', () => {
    const k1 = makeKey({ sessionId: 's1' });
    const k2 = makeKey({ sessionId: 's2' });

    cache.set(k1, makeDecision());
    cache.set(k2, makeDecision());

    const removed = cache.invalidate((e) => e.key.sessionId === 's1');
    expect(removed).toBe(1);
    expect(cache.get(k1)).toBeNull();
    expect(cache.get(k2)).not.toBeNull();
  });

  it('invalidate returns 0 when no entries match', () => {
    cache.set(makeKey({ sessionId: 's1' }), makeDecision());
    const removed = cache.invalidate((e) => e.key.sessionId === 's2');
    expect(removed).toBe(0);
    expect(cache.size).toBe(1);
  });

  // ── Clear ───────────────────────────────────────────────────────────────

  it('clear removes all entries', () => {
    cache.set(makeKey({ sessionId: 's1' }), makeDecision());
    cache.set(makeKey({ sessionId: 's2' }), makeDecision());

    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.get(makeKey({ sessionId: 's1' }))).toBeNull();
  });

  // ── Cross-session isolation ─────────────────────────────────────────────

  it('isolates entries by sessionId', () => {
    const k1 = makeKey({ sessionId: 's1' });
    cache.set(k1, makeDecision({ model: 'm1' }));

    const k2 = makeKey({ sessionId: 's2' });
    expect(cache.get(k2)).toBeNull();
  });
});
