import type { ModelProfile, QualityScores } from './shared-types';
import { benchmarkTrustFactor } from './eligibility';

export interface LabPrior {
  /** Keyed by normalised lab/family (lowercase, spaces/hyphens unified). */
  readonly scores: QualityScores;
  /** Effective number of scored models contributing (trust-weighted). */
  readonly support: number;
  /** Mean benchmark trust (0-1) across contributing models. */
  readonly meanTrust: number;
}

function normaliseLab(value: string | undefined): string {
  return (value ?? '').trim().toLocaleLowerCase().replace(/[\s_-]+/g, '-');
}

function familyKey(profile: ModelProfile): string {
  // Prefer provider (lab) over family string so a new flagship inherits
  // the lab mean even when its family spelling is novel.
  const provider = normaliseLab(profile.provider);
  return provider.length > 0 ? provider : normaliseLab(profile.model);
}

/**
 * Hierarchical lab priors from benchmark-scored profiles. Each scored
 * model contributes trust-weighted coverage per dimension; uncovered
 * dimensions fall back to that lab's covered-dimension mean (not a global
 * constant). Unscored profiles never contribute.
 */
export function computeLabPriors(profiles: readonly ModelProfile[]): Map<string, LabPrior> {
  const accum = new Map<
    string,
    { sum: Record<'code' | 'reasoning' | 'instructionFollowing', number>; weight: Record<'code' | 'reasoning' | 'instructionFollowing', number>; support: number; trustSum: number }
  >();

  for (const profile of profiles) {
    if (profile.scoreSnapshot === undefined || profile.scoreSnapshot.evidence.length === 0) {
      continue;
    }
    const trust = benchmarkTrustFactor(profile);
    if (trust <= 0) continue;
    const key = familyKey(profile);
    const dims: Array<'code' | 'reasoning' | 'instructionFollowing'> = [
      'code',
      'reasoning',
      'instructionFollowing',
    ];
    const covered = dims.filter((dim) => (profile.scoreSnapshot?.coveredDimensions ?? []).includes(dim));
    if (covered.length === 0) continue;
    let entry = accum.get(key);
    if (entry === undefined) {
      entry = {
        sum: { code: 0, reasoning: 0, instructionFollowing: 0 },
        weight: { code: 0, reasoning: 0, instructionFollowing: 0 },
        support: 0,
        trustSum: 0,
      };
      accum.set(key, entry);
    }
    // Community volume (votes/observations) widens support without
    // pretending to be a benchmark: a well-voted model counts a little
    // more toward its lab prior than a single-vote one.
    const meanSampleSize = Math.max(
      ...profile.scoreSnapshot.evidence.map((item) => item.sampleSize ?? 0),
      0,
    );
    const communityBoost = 1 + Math.log10(meanSampleSize + 1) / 4;
    entry.support += trust * communityBoost;
    entry.trustSum += trust;
    for (const dim of covered) {
      entry.sum[dim] += profile.qualityScores[dim] * trust;
      entry.weight[dim] += trust;
    }
  }

  const priors = new Map<string, LabPrior>();
  for (const [key, entry] of accum) {
    const mean = (dim: 'code' | 'reasoning' | 'instructionFollowing') =>
      entry.weight[dim] > 0 ? entry.sum[dim] / entry.weight[dim] : 0;
    const dims = ['code', 'reasoning', 'instructionFollowing'] as const;
    const fallback =
      dims
        .map((dim) => (entry.weight[dim] > 0 ? entry.sum[dim] / entry.weight[dim] : undefined))
        .find((value) => value !== undefined) ?? 5.5;
    priors.set(key, {
      scores: {
        code: entry.weight.code > 0 ? mean('code') : fallback,
        reasoning: entry.weight.reasoning > 0 ? mean('reasoning') : fallback,
        speed: 5,
        instructionFollowing:
          entry.weight.instructionFollowing > 0 ? mean('instructionFollowing') : fallback,
      },
      support: entry.support,
      meanTrust: entry.support > 0 ? entry.trustSum / entry.support : 0,
    });
  }
  return priors;
}

/**
 * Shrinkage estimate for a new model: direct evidence blended against the
 * lab prior. `k` is the fraction of trust that direct evidence carries —
 * 0 for a fresh model (pure prior), 1 when fully benchmarked. Priors never
 * outrank measured evidence because this estimate is only ever used when
 * the model itself has no benchmark snapshot (see routing's probationary
 * pool), and `computeQualityScore` discounts estimates by a further 0.85.
 */
export function shrunkEstimate(
  prior: QualityScores | undefined,
  input: { toolCall: boolean; reasoning: boolean; structuredOutput: boolean },
  fallback: number,
  evidenceWeight = 0,
): QualityScores {
  const baseline = prior !== undefined
    ? (prior.code + prior.reasoning + prior.instructionFollowing) / 3
    : fallback;
  const direct = {
    reasoning: baseline + (input.reasoning ? 0.7 : -0.3),
    code: baseline + (input.toolCall ? 0.5 : 0),
    instructionFollowing: baseline + (input.structuredOutput ? 0.3 : 0),
  };
  const k = Math.max(0, Math.min(1, evidenceWeight));
  const cl = (value: number) => Math.max(0, Math.min(10, Math.round(value * 10) / 10));
  if (prior === undefined) {
    return {
      code: cl(direct.code),
      reasoning: cl(direct.reasoning),
      speed: 5,
      instructionFollowing: cl(direct.instructionFollowing),
    };
  }
  const mix = (priorValue: number, directValue: number) => cl(priorValue * (1 - k) + directValue * k);
  return {
    code: mix(prior.code, direct.code),
    reasoning: mix(prior.reasoning, direct.reasoning),
    speed: 5,
    instructionFollowing: mix(prior.instructionFollowing, direct.instructionFollowing),
  };
}
