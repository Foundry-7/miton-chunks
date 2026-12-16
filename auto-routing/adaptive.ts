import type {
  CostProfile,
  ModelProfile,
  RoutingProfile,
  SessionMixSnapshot,
  SessionUsageMix,
} from './shared-types';

/**
 * Adaptive routing layer (ADR-0126).
 *
 * Pure functions that translate the running session's observed
 * input/output/cache-read mix into:
 *
 * 1. An `AdaptiveShift` — a delta to apply on top of the static
 *    `RoutingProfile.{weightQuality, weightCost, weightSpeed}` so the
 *    scoring engine weights quality/cost/speed appropriately for the
 *    observed usage pattern.
 *
 * 2. An `effectiveCostPerMillion()` — the model's *blended* per-million
 *    token price given the observed mix of input / output / cache-read /
 *    cache-write tokens. Cache-heavy sessions can flip the relative
 *    ranking of models whose headline `costPerMillionInput` looks higher
 *    than a competitor's but whose `costPerMillionCacheRead` is much
 *    cheaper.
 *
 * This file is pure (no IO, no time, no randomness). All exported
 * functions are deterministic and unit-testable. The sample-size guard
 * (`COLD_START_THRESHOLD`) returns `null` from `computeAdaptiveShift` so
 * the caller can fall back to the unmodified static profile weights
 * until enough data exists.
 */

/** Minimum number of recorded turns before adaptive reshaping engages. */
export const COLD_START_THRESHOLD = 10;

/** When cacheRead ratio exceeds this, shift cost weight up to favour cache-friendly pricing. */
export const CACHE_HIT_THRESHOLD = 0.6;
/** When output ratio exceeds this, shift cost weight up and speed weight down. */
export const OUTPUT_BIAS_THRESHOLD = 0.7;
/** Maximum absolute delta applied to any single weight. */
export const MAX_WEIGHT_DELTA = 0.15;

/**
 * Default deltas applied when the relevant threshold is crossed. The
 * `computeAdaptiveShift` function sums these then clamps the result so
 * the total magnitude never exceeds `MAX_WEIGHT_DELTA`.
 */
const CACHE_HIT_BOOST_COST = 0.1;
const OUTPUT_BIAS_BOOST_COST = 0.08;
const OUTPUT_BIAS_PENALTY_SPEED = 0.05;

export interface AdaptiveShift {
  readonly deltaQuality: number;
  readonly deltaCost: number;
  readonly deltaSpeed: number;
  /** Human-readable summary of why the shift fired; appended to RoutingDecision.reason. */
  readonly reason: string;
}

export interface ComputeSessionMixInput {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly sampleSize: number;
}

/**
 * Derive a {@link SessionUsageMix} from raw counters. Pure function;
 * division-by-zero is handled by returning 0 for the affected ratio.
 *
 * Negative inputs are clamped to zero so a malformed usage event does
 * not poison the mix.
 */
export function computeSessionMix(input: ComputeSessionMixInput): SessionUsageMix {
  const inputTokens = Math.max(0, input.inputTokens);
  const outputTokens = Math.max(0, input.outputTokens);
  const cacheReadTokens = Math.max(0, input.cacheReadTokens);
  const cacheWriteTokens = Math.max(0, input.cacheWriteTokens);
  const sampleSize = Math.max(0, input.sampleSize);

  // `inputTokens` is the uncached/miss side of the provider-neutral usage
  // contract. Cache writes are prompt tokens too, so leaving them out makes a
  // write-heavy first turn look healthier than it was.
  const inputPlusCache = inputTokens + cacheReadTokens + cacheWriteTokens;
  const inputPlusOutput = inputTokens + outputTokens;

  const cacheHitRatio = inputPlusCache === 0 ? 0 : cacheReadTokens / inputPlusCache;
  const inputOutputRatio = inputPlusOutput === 0 ? 0 : outputTokens / inputPlusOutput;

  return {
    totalInputTokens: inputTokens,
    totalOutputTokens: outputTokens,
    totalCacheReadTokens: cacheReadTokens,
    totalCacheWriteTokens: cacheWriteTokens,
    sampleSize,
    cacheHitRatio,
    inputOutputRatio,
    lastUpdated: new Date(0).toISOString(),
  };
}

/**
 * Compute the adaptive shift to apply on top of the static
 * `RoutingProfile` weights for the given observed mix. Returns `null`
 * when the sample size is below {@link COLD_START_THRESHOLD} so callers
 * can detect "not enough data yet" without inspecting numbers.
 *
 * The `staticProfile` parameter is part of the public API for future
 * per-profile customisation (e.g. amplifying the shift on cost-favoured
 * profiles) and is currently unused — keep it in the signature so
 * callers can supply the profile without churn when that logic lands.
 */
export function computeAdaptiveShift(
  mix: SessionUsageMix,
  staticProfile: RoutingProfile,
): AdaptiveShift | null {
  // Reference `staticProfile` so strict `noUnusedParameters` is happy
  // while keeping the parameter part of the public API for the next
  // iteration of the adaptive layer.
  void staticProfile;
  if (mix.sampleSize < COLD_START_THRESHOLD) {
    return null;
  }

  let deltaCost = 0;
  let deltaSpeed = 0;
  const reasons: string[] = [];

  if (mix.cacheHitRatio >= CACHE_HIT_THRESHOLD) {
    deltaCost += CACHE_HIT_BOOST_COST;
    reasons.push(
      `cache-read ${(mix.cacheHitRatio * 100).toFixed(0)}% (≥ ${(CACHE_HIT_THRESHOLD * 100).toFixed(0)}%)`,
    );
  }

  if (mix.inputOutputRatio >= OUTPUT_BIAS_THRESHOLD) {
    deltaCost += OUTPUT_BIAS_BOOST_COST;
    deltaSpeed -= OUTPUT_BIAS_PENALTY_SPEED;
    reasons.push(
      `output-heavy ${(mix.inputOutputRatio * 100).toFixed(0)}% (≥ ${(OUTPUT_BIAS_THRESHOLD * 100).toFixed(0)}%)`,
    );
  }

  // Honour the static profile's cost lean: when the user picked a
  // cost-favoured profile, the shift should not exceed its baseline
  // weight plus the cap. We only clamp the absolute magnitude here —
  // the scoring engine handles the 0..1 sum invariant downstream.
  deltaCost = clampMagnitude(deltaCost, MAX_WEIGHT_DELTA);
  deltaSpeed = clampMagnitude(deltaSpeed, MAX_WEIGHT_DELTA);

  const reason = reasons.length === 0 ? '' : `adaptive: ${reasons.join('; ')}`;
  return {
    deltaQuality: 0,
    deltaCost,
    deltaSpeed,
    reason,
  };
}

export interface EffectiveCostBreakdown {
  readonly totalUsdPerMillion: number;
  readonly inputShare: number;
  readonly outputShare: number;
  readonly cacheReadShare: number;
  readonly cacheWriteShare: number;
}

/**
 * Compute the per-million-token cost for a model given the observed mix.
 * When the mix has zero recorded tokens, fall back to the headline
 * `costPerMillionInput + costPerMillionOutput` sum so cold sessions are
 * still comparable to static catalog pricing.
 */
export function effectiveCostPerMillion(
  cost: CostProfile,
  mix: SessionUsageMix,
): EffectiveCostBreakdown {
  const denom =
    mix.totalInputTokens +
    mix.totalOutputTokens +
    mix.totalCacheReadTokens +
    mix.totalCacheWriteTokens;

  if (denom === 0) {
    return {
      totalUsdPerMillion: cost.costPerMillionInput + cost.costPerMillionOutput,
      inputShare: 1,
      outputShare: 0,
      cacheReadShare: 0,
      cacheWriteShare: 0,
    };
  }

  const inputShare = mix.totalInputTokens / denom;
  const outputShare = mix.totalOutputTokens / denom;
  const cacheReadShare = mix.totalCacheReadTokens / denom;
  const cacheWriteShare = mix.totalCacheWriteTokens / denom;

  const totalUsdPerMillion =
    cost.costPerMillionInput * inputShare +
    cost.costPerMillionOutput * outputShare +
    cost.costPerMillionCacheRead * cacheReadShare +
    cost.costPerMillionCacheWrite * cacheWriteShare;

  return {
    totalUsdPerMillion,
    inputShare,
    outputShare,
    cacheReadShare,
    cacheWriteShare,
  };
}

/**
 * Convenience wrapper that reads `profile.cost` and returns just the
 * per-million total.
 */
export function effectiveCostPerMillionForProfile(
  profile: ModelProfile,
  mix: SessionUsageMix,
): number {
  return effectiveCostPerMillion(profile.cost, mix).totalUsdPerMillion;
}

/**
 * Treasury downshift trigger (ADR-0126 §5). Returns `null` when the
 * session's effective $/M tokens is within `RATIO` of the category
 * median; otherwise returns a one-step-downshift suggestion.
 *
 * The trigger is *advisory* — the caller is responsible for combining it
 * with budget-exhaustion checks (which take priority) and for the actual
 * profile mutation.
 */
export interface AdaptiveDownshiftDecision {
  readonly downshift: boolean;
  readonly reason: string;
  readonly effectiveUsdPerMillion: number;
  readonly medianUsdPerMillion: number;
  readonly overagePercent: number;
}

/** Ratio above the median at which the trigger fires. */
export const ADAPTIVE_DOWNSHIFT_RATIO = 1.2;

export function shouldAdaptiveDownshift(
  snapshot: SessionMixSnapshot,
  currentProfilePosition: number,
): AdaptiveDownshiftDecision | null {
  // Free (position 0) is the floor — no further downshift possible.
  if (currentProfilePosition <= 0) return null;
  // Median must be known.
  if (snapshot.categoryMedianUsdPerMillion <= 0) return null;
  // Sample size guard: same threshold as the scoring shift.
  if (snapshot.mix.sampleSize < COLD_START_THRESHOLD) return null;

  const ratio = snapshot.effectiveUsdPerMillion / snapshot.categoryMedianUsdPerMillion;
  if (ratio <= ADAPTIVE_DOWNSHIFT_RATIO) return null;

  const overagePercent = Math.round((ratio - 1) * 100);
  return {
    downshift: true,
    reason: `Effective $${snapshot.effectiveUsdPerMillion.toFixed(2)}/M is ${overagePercent}% above the running median for this category — downshift one position cheaper?`,
    effectiveUsdPerMillion: snapshot.effectiveUsdPerMillion,
    medianUsdPerMillion: snapshot.categoryMedianUsdPerMillion,
    overagePercent,
  };
}

/**
 * Clamp a single signed delta so its absolute value never exceeds
 * `magnitude`.
 */
function clampMagnitude(value: number, magnitude: number): number {
  if (value > magnitude) return magnitude;
  if (value < -magnitude) return -magnitude;
  return value;
}
