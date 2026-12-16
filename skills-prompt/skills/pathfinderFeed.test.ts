import type { RoutingDecision } from './shared-types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emitSkillUsageSignal } from './pathfinderFeed';

const DECISION: RoutingDecision = {
  model: 'example/model-9',
  provider: 'anthropic',
  reason: 'Balanced fit',
  estimatedCostPerMillionTokens: 18,
  alternativeModels: ['openai/example/model-10'],
  category: 'code_review',
  profile: 2,
};

describe('emitSkillUsageSignal', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('should emit the canonical skill id, routing decision, metadata, and ISO timestamp', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-23T10:30:00.000Z'));

    const signal = emitSkillUsageSignal('code-review', 'session-1', DECISION, {
      preferredModel: 'example/model-9',
      category: 'code_review',
    });

    expect(signal).toEqual({
      skillId: 'code-review',
      sessionId: 'session-1',
      routingDecision: DECISION,
      preferredModel: 'example/model-9',
      preferredCategory: 'code_review',
      timestamp: '2026-07-23T10:30:00.000Z',
    });
    expect(Number.isNaN(Date.parse(signal.timestamp))).toBe(false);
  });

  it('should omit preference metadata when the skill does not declare it', () => {
    const signal = emitSkillUsageSignal('wiki', 'session-2', DECISION);

    expect(signal.preferredModel).toBeUndefined();
    expect(signal.preferredCategory).toBeUndefined();
  });

  it('should reject an empty skill id', () => {
    expect(() => emitSkillUsageSignal('   ', 'session-1', DECISION)).toThrow('skillId');
  });

  it('should reject an empty session id', () => {
    expect(() => emitSkillUsageSignal('code-review', '   ', DECISION)).toThrow('sessionId');
  });
});
