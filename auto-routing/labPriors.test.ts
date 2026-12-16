import { describe, expect, it } from 'vitest';
import type { ModelProfile } from './shared-types';
import { computeLabPriors } from './labPriors';
import { route } from './routing';
import { seedToProfile } from './merge';
import type { SeedModelEntry } from './shared-types';

function makeSeed(model: string, provider = 'acme'): SeedModelEntry {
  return {
    provider,
    model,
    displayName: model,
    providerType: 'openai',
    releaseDate: '2026-01-01',
    contextWindow: 128000,
    maxOutput: 8192,
    capabilities: {
      contextWindow: 128000,
      maxOutput: 8192,
      supportsTools: true,
      supportsThinking: true,
      supportsImages: false,
      supportsJsonMode: true,
      supportsPromptCache: false,
    },
    cost: { costPerMillionInput: 1, costPerMillionOutput: 2, costPerMillionCacheRead: 0, costPerMillionCacheWrite: 0 },
    strengths: [],
    summary: '',
  };
}

function scored(model: string, code: number, reasoning: number, instructionFollowing: number, provider = 'acme'): ModelProfile {
  const profile = seedToProfile(makeSeed(model, provider));
  const qualityScores = { code, reasoning, speed: 5, instructionFollowing };
  const qualitySources = {
    code: { artificialAnalysis: code, userDelta: 0 },
    reasoning: { artificialAnalysis: reasoning, userDelta: 0 },
    speed: { userDelta: 0 },
    instructionFollowing: { artificialAnalysis: instructionFollowing, userDelta: 0 },
  };
  return {
    ...profile,
    qualityScores,
    qualitySources,
    scoreSnapshot: {
      qualityScores,
      qualitySources,
      lastUpdated: '2026-01-01T00:00:00.000Z',
      confidence: 0.9,
      coveredDimensions: ['code', 'reasoning', 'instructionFollowing'],
      evidence: [
        {
          source: 'artificial-analysis',
          sourceLabel: 'Artificial Analysis',
          sourceUrl: 'https://example.test/aa',
          methodologyUrl: 'https://example.test/aa',
          retrievedAt: '2026-01-01T00:00:00.000Z',
          sourceModel: model,
          metric: 'index',
          dimension: 'code',
          rawScore: code * 10,
          rawScale: '0-100',
          normalisedScore: code,
          sampleSize: 100,
          match: 'exact',
        },
      ],
    },
  };
}

describe('computeLabPriors', () => {
  it('averages scored models from one lab per dimension', () => {
    const priors = computeLabPriors([
      scored('one', 8, 8, 8),
      scored('two', 6, 6, 6),
      scored('three', 10, 10, 10, 'other'),
    ]);
    const acme = priors.get('acme');
    expect(acme).toBeDefined();
    expect(acme?.scores.code).toBeCloseTo(7);
    expect(acme?.scores.reasoning).toBeCloseTo(7);
    expect(priors.get('other')?.scores.code).toBeCloseTo(10);
  });

  it('ignores unscored profiles so priors only come from measured work', () => {
    const unscored = seedToProfile(makeSeed('new-model'));
    const priors = computeLabPriors([scored('one', 8, 8, 8), unscored]);
    expect(priors.get('acme')?.scores.code).toBeCloseTo(8);
  });
});

describe('probationary routing', () => {
  it('admits one new model from a scored lab as a probationary candidate', () => {
    const scoredModel = scored('flagship', 8, 8, 8);
    const fresh = seedToProfile(makeSeed('flagship-next'));
    const decision = route({
      userMessage: 'Hello, build a sort function',
      candidates: [scoredModel, fresh],
      requireBenchmarkScore: true,
    });
    expect(decision).not.toBeNull();
  });

  it('excludes a fresh model when its lab has no scored history', () => {
    const fresh = seedToProfile(makeSeed('lone-model', 'unknown-lab'));
    const otherScored = scored('other-flagship', 8, 8, 8, 'other-lab');
    const decision = route({
      userMessage: 'Hello, build a sort function',
      candidates: [otherScored, fresh],
      requireBenchmarkScore: true,
    });
    expect(decision?.model).toBe('other-flagship');
  });
});
