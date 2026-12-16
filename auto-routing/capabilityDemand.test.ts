import { describe, expect, it } from 'vitest';
import type { SeedModelEntry } from './shared-types';
import { deriveRoutingCapabilityDemand, scoreCapabilityFit } from './capabilityDemand';
import { route } from './routing';
import { seedToProfile } from './merge';

function makeSeed(overrides: Partial<SeedModelEntry> = {}): SeedModelEntry {
  return {
    provider: 'openrouter',
    model: 'test-model',
    displayName: 'Test Model',
    providerType: 'openrouter',
    releaseDate: '2026-01-01',
    contextWindow: 32_000,
    maxOutput: 8_192,
    capabilities: {
      contextWindow: 32_000,
      maxOutput: 8_192,
      supportsTools: true,
      supportsThinking: false,
      supportsImages: false,
      supportsPromptCache: false,
      supportsJsonMode: true,
    },
    cost: {
      costPerMillionInput: 0.1,
      costPerMillionOutput: 0.2,
      costPerMillionCacheRead: 0,
      costPerMillionCacheWrite: 0,
    },
    strengths: ['code', 'cheap', 'fast'],
    summary: 'Test model.',
    ...overrides,
  };
}

describe('prompt capability demand', () => {
  it('recognises cheap boilerplate work', () => {
    const demand = deriveRoutingCapabilityDemand(
      'Create a simple CRUD route as boilerplate.',
      'code_generation',
    );

    expect(demand.complexity).toBe('boilerplate');
    expect(demand.preferred).toEqual(expect.arrayContaining(['code', 'cheap', 'fast']));
    expect(demand.signals).toContain('boilerplate');
  });

  it('recognises multi-step, risky and large-context work', () => {
    const demand = deriveRoutingCapabilityDemand(
      'Implement a secure multi-step migration across the entire repository with rollback, tests and concurrency review.',
      'code_generation',
    );

    expect(demand.complexity).toBe('demanding');
    expect(demand.preferred).toEqual(
      expect.arrayContaining(['code', 'reasoning', 'tool_use', 'long_context']),
    );
    expect(demand.signals).toEqual(
      expect.arrayContaining(['long-context', 'tool-use', 'high-risk', 'multi-step']),
    );
  });

  it('scores a capable model above a boilerplate specialist for demanding work', () => {
    const cheap = seedToProfile(
      makeSeed({ model: 'cheap', displayName: 'Cheap', strengths: ['code', 'cheap', 'fast'] }),
    );
    const capable = seedToProfile(
      makeSeed({
        model: 'capable',
        displayName: 'Capable',
        contextWindow: 200_000,
        capabilities: {
          ...makeSeed().capabilities,
          contextWindow: 200_000,
          supportsThinking: true,
        },
        strengths: ['code', 'reasoning', 'tool_use', 'long_context'],
        cost: {
          costPerMillionInput: 5,
          costPerMillionOutput: 5,
          costPerMillionCacheRead: 0,
          costPerMillionCacheWrite: 0,
        },
      }),
    );

    const boilerplate = route({
      userMessage: 'Create a simple CRUD route as boilerplate.',
      taskCategory: 'code_generation',
      candidates: [cheap, capable],
      routingProfile: 2,
    });
    const demanding = route({
      userMessage:
        'Implement a secure multi-step migration across the entire repository with rollback, tests and concurrency review.',
      taskCategory: 'code_generation',
      candidates: [cheap, capable],
      routingProfile: 2,
    });

    expect(boilerplate?.model).toBe('cheap');
    expect(demanding?.model).toBe('capable');
    const demandingEvidence = demanding?.routingEvidence;
    expect(demandingEvidence?.capabilityDemand?.complexity).toBe('demanding');
    expect(demandingEvidence?.capabilityFit).toBeGreaterThan(
      scoreCapabilityFit(
        cheap,
        demandingEvidence?.capabilityDemand ?? {
          complexity: 'demanding',
          confidence: 0.5,
          preferred: [],
          required: [],
          signals: [],
        },
      ),
    );
  });

  it('keeps capability fit bounded and transparent', () => {
    const profile = seedToProfile(makeSeed());
    const demand = deriveRoutingCapabilityDemand('Explain a regex.', 'simple_chat');
    const fit = scoreCapabilityFit(profile, demand);
    expect(fit).toBeGreaterThanOrEqual(0);
    expect(fit).toBeLessThanOrEqual(10);
  });

  it('ignores negated tools and a singular next step for simple factual replies', () => {
    const demand = deriveRoutingCapabilityDemand(
      'In one sentence, say whether this project already has a plan and name its next step; do not edit files or run tools.',
      'simple_chat',
    );

    expect(demand.complexity).toBe('boilerplate');
    expect(demand.signals).toEqual([]);
    expect(demand.preferred).toEqual(['fast']);
  });

  it('retains demanding signals when a prompt requests a full, hard audit', () => {
    const demand = deriveRoutingCapabilityDemand(
      'Perform a hard audit across the entire repository. Inspect and validate persistence, then run tests and report evidence.',
      'code_review',
    );

    expect(demand.complexity).toBe('demanding');
    expect(demand.preferred).toEqual(
      expect.arrayContaining(['code', 'reasoning', 'tool_use', 'long_context']),
    );
    expect(demand.signals).toEqual(
      expect.arrayContaining(['long-context', 'tool-use', 'multi-step', 'high-complexity']),
    );
  });
});
