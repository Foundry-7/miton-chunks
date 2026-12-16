import type { CrossFeedInput, ModelProfile, SkillSignal } from './shared-types';
import { describe, expect, it } from 'vitest';
import { MODELS_SEED } from './data';
import { getRoutingProfile } from './data/scoring-weights';
import { seedToProfile } from './merge';
import { computeCostEfficiency, scoreModel } from './scoring';

const seed = MODELS_SEED.find((entry) => entry.model === 'example/model-1');
if (seed === undefined) throw new Error('Missing scoring fixture model');
const profile: ModelProfile = seedToProfile(seed);
const routingProfile = getRoutingProfile(2);

function scoreWith(signals?: readonly SkillSignal[]) {
  const crossFeed: CrossFeedInput | undefined =
    signals === undefined ? undefined : { skillSignals: signals };
  return scoreModel(profile, 'code_review', routingProfile, undefined, crossFeed);
}

describe('scoreModel skill signals', () => {
  it('should preserve the baseline when skill signals are absent or empty', () => {
    const baseline = scoreWith();
    const empty = scoreWith([]);

    expect(empty.total).toBe(baseline.total);
    expect(empty.skillSignalBonus).toBe(0);
    expect(empty.skillInfluences).toEqual([]);
  });

  it('should add 0.05 for an exact preferred-model match', () => {
    const baseline = scoreWith();
    const enriched = scoreWith([
      { skillId: 'code-review', preferredModel: profile.model, invocationCount: 10 },
    ]);

    expect(enriched.total).toBeCloseTo(baseline.total + 0.05, 8);
    expect(enriched.skillSignalBonus).toBeCloseTo(0.05, 8);
    expect(enriched.skillInfluences).toEqual([
      {
        skillId: 'code-review',
        invocationCount: 10,
        modelMatched: true,
        categoryMatched: false,
        bonusApplied: 0.05,
      },
    ]);
  });

  it('should add 0.03 for a preferred-category match', () => {
    const baseline = scoreWith();
    const enriched = scoreWith([
      { skillId: 'review', preferredCategory: 'code_review', invocationCount: 4 },
    ]);

    expect(enriched.total).toBeCloseTo(baseline.total + 0.03, 8);
    expect(enriched.skillSignalBonus).toBeCloseTo(0.03, 8);
  });

  it('should add 0.08 when model and category both match', () => {
    const baseline = scoreWith();
    const enriched = scoreWith([
      {
        skillId: 'code-review',
        preferredModel: profile.model,
        preferredCategory: 'code_review',
        invocationCount: 20,
      },
    ]);

    expect(enriched.total).toBeCloseTo(baseline.total + 0.08, 8);
    expect(enriched.skillSignalBonus).toBeCloseTo(0.08, 8);
  });

  it('should cap the aggregate skill contribution at 0.15', () => {
    const baseline = scoreWith();
    const enriched = scoreWith(
      Array.from({ length: 4 }, (_, index) => ({
        skillId: `review-${String(index)}`,
        preferredModel: profile.model,
        preferredCategory: 'code_review' as const,
        invocationCount: index + 1,
      })),
    );

    expect(enriched.total).toBeCloseTo(baseline.total + 0.15, 8);
    expect(enriched.skillSignalBonus).toBeCloseTo(0.15, 8);
    expect(
      enriched.skillInfluences.reduce((total, influence) => total + influence.bonusApplied, 0),
    ).toBeCloseTo(0.15, 8);
  });

  it('should ignore non-matching signals', () => {
    const baseline = scoreWith();
    const enriched = scoreWith([
      {
        skillId: 'writing',
        preferredModel: 'another-model',
        preferredCategory: 'creative_writing',
        invocationCount: 12,
      },
    ]);

    expect(enriched.total).toBe(baseline.total);
    expect(enriched.skillInfluences).toEqual([]);
  });
});

describe('pricing confidence', () => {
  it('gives a zero-cost efficiency bonus only when pricing is known', () => {
    const knownFree = {
      ...profile,
      pricingKnown: true,
      freeTier: true,
      cost: {
        costPerMillionInput: 0,
        costPerMillionOutput: 0,
        costPerMillionCacheRead: 0,
        costPerMillionCacheWrite: 0,
      },
    };
    const unknownZero = { ...knownFree, pricingKnown: false };

    expect(computeCostEfficiency(knownFree)).toBe(10);
    expect(computeCostEfficiency(unknownZero)).toBe(5);
  });
});
