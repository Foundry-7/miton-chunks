import { describe, expect, it } from 'vitest';
import type { ResolvedCacheProfile, StreamParams } from './shared-types';
import {
  applyCachePlan,
  buildCachePlan,
  evaluateCacheWarmup,
  inheritSubagentCachePlan,
} from './cachePlan';
import { analyseCacheability, type CacheAnalysis } from './caching';

const analysis: CacheAnalysis = {
  cacheablePositions: [2],
  cacheSystemPrompt: true,
  estimatedHitRatio: 0.5,
  cacheKey: 'legacy',
};

function profile(overrides: Partial<ResolvedCacheProfile>): ResolvedCacheProfile {
  return {
    id: 'test-profile',
    providerFamily: 'openai',
    modelId: 'example/model-21',
    providerId: 'openai',
    cacheKind: 'implicit-prefix',
    scopes: ['system', 'tools', 'messages'],
    breakpointStrategy: 'automatic-prefix',
    ttlOptions: ['provider-default'],
    supportsPromptKey: true,
    supportsNamedResource: false,
    invalidationRules: [],
    usageFields: {
      totalPromptTokens: [],
      cacheHitTokens: [],
      cacheWriteTokens: [],
      cacheMissTokens: [],
    },
    source: 'adapter',
    confidence: 'medium',
    ...overrides,
  };
}

describe('buildCachePlan', () => {
  it('does not mark a volatile system prefix cacheable even for a cache-capable route', () => {
    const result = analyseCacheability({
      systemPrompt: 'Stable instructions {session_id}',
      messages: [],
      toolCount: 0,
      supportsCache: true,
    });
    expect(result.cacheSystemPrompt).toBe(false);
  });

  it('should build an OpenAI key from layout and tool contract identity', () => {
    const plan = buildCachePlan({
      profile: profile({}),
      analysis,
      toolNames: ['read', 'question'],
      toolContractFingerprint: 'tools-v1',
    });
    expect(plan.promptCacheKey).toContain('openai:model-21');
    expect(plan.breakpoints).toHaveLength(0);
  });

  it('should emit Anthropic breakpoints only for an explicit profile', () => {
    const plan = buildCachePlan({
      profile: profile({
        id: 'anthropic-test',
        providerId: 'anthropic',
        providerFamily: 'anthropic',
        modelId: 'example/model-14',
        cacheKind: 'explicit-breakpoint',
        breakpointStrategy: 'tools-system-messages',
        ttlOptions: ['5m'],
        supportsPromptKey: false,
      }),
      analysis,
      toolNames: ['read'],
    });
    expect(plan.breakpoints).toEqual([
      { messageIndex: 0, scope: 'tools', ttl: '5m' },
      { messageIndex: -1, scope: 'system', ttl: '5m' },
      { messageIndex: 2, scope: 'messages', ttl: '5m' },
    ]);
  });

  it('should remove legacy cache controls when the resolved profile is unknown', () => {
    const params: StreamParams = {
      model: 'unknown',
      messages: [],
      cacheControl: [{ messageIndex: -1, ttl: '5m' }],
      providerOptions: { unrelated: true },
    };
    const plan = buildCachePlan({
      profile: profile({
        id: 'unknown',
        providerId: 'custom',
        providerFamily: 'unknown',
        modelId: 'unknown',
        cacheKind: 'unknown',
        breakpointStrategy: 'none',
        ttlOptions: [],
        supportsPromptKey: false,
      }),
      analysis,
      toolNames: [],
    });
    const applied = applyCachePlan(params, plan);
    expect(applied.cacheControl).toBeUndefined();
    expect(applied.providerOptions).toMatchObject({ unrelated: true });
  });

  it('does not emit local controls before a runtime probe verifies them', () => {
    const plan = buildCachePlan({
      profile: profile({
        providerFamily: 'vllm',
        cacheKind: 'local-kv',
        supportsPromptKey: false,
        source: 'adapter',
      }),
      analysis,
      toolNames: [],
    });
    expect(plan.providerOptions).not.toHaveProperty('prefix');
  });

  it('detects approaching TTL expiry as a display-only hint (no request is built)', () => {
    const anthropicProfile = profile({
      id: 'anthropic-test',
      providerId: 'anthropic',
      providerFamily: 'anthropic',
      modelId: 'example/model-22',
      cacheKind: 'explicit-breakpoint',
      breakpointStrategy: 'tools-system-messages',
      ttlOptions: ['5m'],
      minimumCacheableTokens: 1024,
      supportsPromptKey: false,
    });
    const plan = buildCachePlan({
      profile: anthropicProfile,
      analysis,
      toolNames: ['read'],
    });

    const early = evaluateCacheWarmup({
      profile: anthropicProfile,
      plan,
      lastActivityAtMs: 1_000,
      nowMs: 60_000,
      estimatedPrefixTokens: 2_048,
    });
    expect(early.shouldWarm).toBe(false);
    expect(early.reason).toBe('within-ttl');

    const nearExpiry = evaluateCacheWarmup({
      profile: anthropicProfile,
      plan,
      lastActivityAtMs: 1_000,
      nowMs: 250_000,
      estimatedPrefixTokens: 2_048,
    });
    expect(nearExpiry.shouldWarm).toBe(true);
    expect(nearExpiry.reason).toBe('near-expiry');
  });

  it('inherits system and tools cache breakpoints for same-route subagents and drops message breakpoints', () => {
    const anthropicProfile = profile({
      id: 'anthropic-test',
      providerId: 'anthropic',
      providerFamily: 'anthropic',
      modelId: 'example/model-22',
      cacheKind: 'explicit-breakpoint',
      breakpointStrategy: 'tools-system-messages',
      ttlOptions: ['5m'],
      supportsPromptKey: true,
    });
    const parentPlan = buildCachePlan({
      profile: anthropicProfile,
      analysis,
      toolNames: ['read', 'grep'],
    });
    const inherited = inheritSubagentCachePlan(parentPlan, {
      providerId: 'anthropic',
      modelId: 'example/model-22',
    });
    expect(inherited).toBeDefined();
    expect(inherited?.promptCacheKey).toBe(parentPlan.promptCacheKey);
    expect(inherited?.breakpoints).toEqual([
      { messageIndex: 0, scope: 'tools', ttl: '5m' },
      { messageIndex: -1, scope: 'system', ttl: '5m' },
    ]);

    const crossRoute = inheritSubagentCachePlan(parentPlan, {
      providerId: 'openai',
      modelId: 'example/model-17',
    });
    expect(crossRoute).toBeUndefined();
  });
});
