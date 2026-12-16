import type {
  ModelProfile,
  QualityScores,
  RoutingProfile,
  RestrictionSet,
  CrossFeedInput,
  RoutingWeightOverrides,
  SessionMixSnapshot,
  SkillRoutingEvidence,
  RoutingCapabilityDemand,
} from './shared-types';
import {
  applyCapabilityComplexityShift,
  capabilityDemandWeight,
  scoreCapabilityFit,
} from './capabilityDemand';
import { getQualityWeight } from './data/scoring-weights';
import { computeAdaptiveShift, effectiveCostPerMillion } from './adaptive';
import { benchmarkTrustFactor } from './eligibility';

interface ScoreBreakdown {
  total: number;
  quality: number;
  costEfficiency: number;
  speed: number;
  skillSignalBonus: number;
  skillInfluences: readonly SkillRoutingEvidence[];
  capabilityFit: number;
}

const MAX_LATENCY_MS = 10000;
const MAX_COST_PER_MILLION = 100;

export function computeQualityScore(profile: ModelProfile, category: string): number {
  const key = getQualityWeight(category);
  const raw = profile.qualityScores[key];
  // Benchmark trust: measured evidence scales with confidence/freshness.
  // Unmeasured family estimates are discounted so they never outrank a
  // measured score of the same number.
  if (profile.scoreSnapshot !== undefined && profile.scoreSnapshot.evidence.length > 0) {
    return raw * benchmarkTrustFactor(profile);
  }
  return raw * 0.85;
}

export function computeCostEfficiency(
  profile: ModelProfile,
  restrictions?: RestrictionSet,
  sessionMix?: SessionMixSnapshot,
): number {
  // Zero values are useful only when the catalogue says pricing was actually
  // published. Unknown rates must neither look free nor win a cost-sensitive
  // tie; a neutral score keeps them eligible under quality-first profiles.
  if (profile.pricingKnown !== true) return 5;

  const totalCost = effectiveCostPerMillion(
    profile.cost,
    sessionMix?.mix ?? {
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheReadTokens: 0,
      totalCacheWriteTokens: 0,
      sampleSize: 0,
      cacheHitRatio: 0,
      inputOutputRatio: 0,
      lastUpdated: new Date(0).toISOString(),
    },
  ).totalUsdPerMillion;
  if (totalCost === 0) {
    return 10;
  }
  const clamped = Math.min(totalCost, MAX_COST_PER_MILLION);
  let score = 10 * (1 - clamped / MAX_COST_PER_MILLION);

  // Soft penalty when restrictions set a maxCostPerMillionTokens cap.
  if (
    restrictions?.maxCostPerMillionTokens !== undefined &&
    totalCost > restrictions.maxCostPerMillionTokens
  ) {
    const overage = totalCost - restrictions.maxCostPerMillionTokens;
    const penalty = Math.min(overage / MAX_COST_PER_MILLION, 1.0) * 5;
    score -= penalty;
  }

  return Math.max(0, score);
}

export function computeSpeedScore(profile: ModelProfile): number {
  if (profile.telemetry.calls === 0) {
    // No measured latency exists — hold neutral. A 'fast' family strength
    // is a heuristic label, not a measurement, and must not allocate speed.
    return 5;
  }
  const latency = profile.telemetry.avgLatencyMs;
  if (latency === 0) {
    return 5;
  }
  const clamped = Math.min(latency, MAX_LATENCY_MS);
  return 10 * (1 - clamped / MAX_LATENCY_MS);
}

const LOCAL_BONUS = 1.5;
const REASONING_BONUS = 1.0;

export function scoreModel(
  profile: ModelProfile,
  category: string,
  routingProfile: RoutingProfile,
  restrictions?: RestrictionSet,
  crossFeed?: CrossFeedInput,
  weightOverrides?: RoutingWeightOverrides,
  sessionMix?: SessionMixSnapshot,
  capabilityDemand?: RoutingCapabilityDemand,
): ScoreBreakdown {
  const quality = computeQualityScore(profile, category);
  const costEfficiency = computeCostEfficiency(profile, restrictions, sessionMix);
  const speed = computeSpeedScore(profile);

  let wQuality =
    weightOverrides?.weightQuality ?? weightOverrides?.quality ?? routingProfile.weightQuality;
  let wCost = weightOverrides?.weightCost ?? weightOverrides?.cost ?? routingProfile.weightCost;
  let wSpeed = weightOverrides?.weightSpeed ?? weightOverrides?.speed ?? routingProfile.weightSpeed;

  if (capabilityDemand !== undefined) {
    const shifted = applyCapabilityComplexityShift(wQuality, wCost, capabilityDemand.complexity);
    wQuality = shifted.qualityWeight;
    wCost = shifted.costWeight;
  }

  // ADR-0126: blend the static profile weights with the adaptive shift
  // computed from the observed session mix. The shift is applied on
  // top of the static weights (or weight overrides when supplied) and
  // then renormalised so the sum stays bounded. The renormalisation
  // preserves the relative proportions between Q/C/S — only the
  // absolute magnitudes change.
  const shift = computeAdaptiveShift(
    sessionMix?.mix ?? {
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheReadTokens: 0,
      totalCacheWriteTokens: 0,
      sampleSize: 0,
      cacheHitRatio: 0,
      inputOutputRatio: 0,
      lastUpdated: new Date(0).toISOString(),
    },
    routingProfile,
  );
  if (shift !== null) {
    wQuality = Math.max(0, wQuality + shift.deltaQuality);
    wCost = Math.max(0, wCost + shift.deltaCost);
    wSpeed = Math.max(0, wSpeed + shift.deltaSpeed);
    const sum = wQuality + wCost + wSpeed;
    if (sum > 0 && sum !== 1) {
      const targetSum = Math.min(sum, 1);
      wQuality = (wQuality / sum) * targetSum;
      wCost = (wCost / sum) * targetSum;
      wSpeed = (wSpeed / sum) * targetSum;
    }
  }

  const capabilityFit =
    capabilityDemand === undefined ? 5 : scoreCapabilityFit(profile, capabilityDemand);
  let total = quality * wQuality + costEfficiency * wCost + speed * wSpeed;
  if (capabilityDemand !== undefined) {
    total += (capabilityFit - 5) * capabilityDemandWeight(capabilityDemand.complexity);
  }

  if (routingProfile.preferLocal && profile.isLocal) {
    total += LOCAL_BONUS;
  }
  if (routingProfile.preferReasoning && profile.strengths.includes('reasoning')) {
    total += REASONING_BONUS;
  }

  // Phase 10.7 Preference-Informed Routing Boost: MemoryStore -> Pathfinder
  if (crossFeed?.memoryHits) {
    let preferenceHits = 0;
    const lowerModel = profile.model.toLowerCase();
    const lowerProvider = profile.provider.toLowerCase();

    for (const hit of crossFeed.memoryHits) {
      if (hit.entry.kind === 'echo_fact') {
        const lowerContent = hit.entry.content.toLowerCase();
        if (lowerContent.includes(lowerModel) || lowerContent.includes(lowerProvider)) {
          preferenceHits++;
        }
      }
    }

    if (preferenceHits > 0) {
      const boost = Math.min(preferenceHits, 3) * 0.05;
      total += boost;
    }
  }

  // Phase 10.8 Headroom Penalties
  if (crossFeed?.treasuryHeadroom) {
    const { ratio, projectedOverageDay } = crossFeed.treasuryHeadroom;
    if (ratio > 0.8) {
      const excess = ratio - 0.8;
      const steps = Math.ceil(excess / 0.1);
      const penalty = Math.min(steps * 0.1, 0.3);
      total -= penalty;
    } else if (projectedOverageDay !== undefined) {
      total -= 0.05;
    }
  }

  const SKILL_MODEL_BONUS = 0.05;
  const SKILL_CATEGORY_BONUS = 0.03;
  const SKILL_MAX_BONUS = 0.15;
  let skillSignalBonus = 0;
  const skillInfluences: SkillRoutingEvidence[] = [];

  if (crossFeed?.skillSignals && crossFeed.skillSignals.length > 0) {
    for (const signal of crossFeed.skillSignals) {
      if (skillSignalBonus >= SKILL_MAX_BONUS) break;
      const modelMatched = signal.preferredModel === profile.model;
      const categoryMatched = signal.preferredCategory === category;
      if (!modelMatched && !categoryMatched) continue;
      let bonus = 0;
      if (modelMatched) bonus += SKILL_MODEL_BONUS;
      if (categoryMatched) bonus += SKILL_CATEGORY_BONUS;
      const applied = Math.min(bonus, SKILL_MAX_BONUS - skillSignalBonus);
      skillSignalBonus += applied;
      skillInfluences.push({
        skillId: signal.skillId,
        invocationCount: signal.invocationCount,
        modelMatched,
        categoryMatched,
        bonusApplied: applied,
      });
    }
    total += skillSignalBonus;
  }

  return {
    total,
    quality,
    costEfficiency,
    speed,
    skillSignalBonus,
    skillInfluences,
    capabilityFit,
  };
}

export function getDominantQualityScore(profile: QualityScores, category: string): string {
  const key = getQualityWeight(category);
  const score = profile[key];
  return `${key}: ${score.toFixed(1)}`;
}

/**
 * Family-typical quality baselines used when a model has no public score
 * evidence. `0–10`, mirroring the `QualityScores` scale. Deliberately
 * conservative — an estimate must never outrank measured evidence.
 */
const FAMILY_QUALITY_BASELINES: Readonly<Record<string, number>> = {
  anthropic: 7.5,
  openai: 7.5,
  google: 7.2,
  gemini: 7.2,
  deepseek: 7.0,
  qwen: 6.8,
  alibaba: 6.8,
  moonshot: 6.8,
  meta: 6.5,
  llama: 6.5,
  mistral: 6.3,
  groq: 6.2,
  cerebras: 6.2,
  minimax: 6.2,
  stepfun: 6.0,
  zai: 6.0,
};

export interface EstimateScoreInput {
  readonly family: string;
  readonly provider: string;
  readonly reasoning: boolean;
  readonly toolCall: boolean;
  readonly structuredOutput: boolean;
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(10, Math.round(value * 10) / 10));
}

/**
 * Estimate quality scores for a model with no external evidence
 * (2026-08-09 models programme).
 *
 * Baseline is the model family's typical quality, nudged by declared
 * capabilities (reasoning lifts the reasoning dimension, tool use lifts
 * code). Speed is deliberately neutral — an estimate must not invent
 * latency claims. Consumers render the result with the explicit
 * provenance label "Estimated — no external evidence yet".
 */
export function estimateQualityScores(input: EstimateScoreInput): QualityScores {
  const familyKey = (input.family || input.provider).toLowerCase();
  const baseline =
    FAMILY_QUALITY_BASELINES[familyKey] ??
    FAMILY_QUALITY_BASELINES[input.provider.toLowerCase()] ??
    5.5;

  return {
    code: clampScore(baseline + (input.toolCall ? 0.5 : 0)),
    reasoning: clampScore(baseline + (input.reasoning ? 0.7 : -0.3)),
    speed: 5,
    instructionFollowing: clampScore(baseline + (input.structuredOutput ? 0.3 : 0)),
  };
}
