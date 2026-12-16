import type { RoutingProfilePosition } from './shared-types';
import { getRoutingProfile } from './data/scoring-weights';

export interface RecommendationTelemetry {
  readonly cacheHitRate?: number;
  readonly sampleSize?: number;
}

export interface RecommendationInput {
  readonly provider: string;
  readonly model: string;
  readonly telemetry?: RecommendationTelemetry;
  /** Current catalogue facts supplied by an app that owns the live catalogue. */
  readonly catalogueFacts?: Pick<RecommendationFacts, 'cacheCapable' | 'cachePricingSignal'>;
}

export type RecommendationConfidence = 'high' | 'medium' | 'low';

export interface RecommendationResult {
  readonly profile: RoutingProfilePosition;
  readonly reason: string;
  readonly confidence: RecommendationConfidence;
  readonly cacheHitRate?: number;
  readonly estimatedSavingUsdPerMillion?: number;
}

export interface RecommendationFacts {
  readonly provider: string;
  readonly cacheCapable: boolean;
  readonly cachePricingSignal: {
    readonly cacheReadPrice: number;
    readonly inputPrice: number;
    readonly supplied: boolean;
  } | null;
  readonly telemetry?: RecommendationTelemetry;
}

export const CACHE_RATIO_THRESHOLD = 0.3;
export const LOW_CACHE_HIT_THRESHOLD = 0.2;
export const TELEMETRY_MIN_SAMPLE = 20;

const VALID_PROFILES: readonly RoutingProfilePosition[] = [0, 1, 2, 3, 4];

export function isRoutingProfilePosition(value: unknown): value is RoutingProfilePosition {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    VALID_PROFILES.includes(value as RoutingProfilePosition)
  );
}

interface UnknownCatalogueLookup {
  readonly cacheCapable: boolean;
  readonly cachePricingSignal: RecommendationFacts['cachePricingSignal'];
}

/**
 * Pathfinder is deliberately catalogue-agnostic.  It may be used by a
 * desktop or CLI caller before a catalogue row has been resolved, but it
 * must not turn an old bundled model snapshot into current pricing facts.
 * Callers that own a live catalogue pass `catalogueFacts` explicitly.
 */
function lookupProviderFacts(provider: string, model: string): UnknownCatalogueLookup {
  if (
    typeof provider !== 'string' ||
    typeof model !== 'string' ||
    provider === '' ||
    model === ''
  ) {
    return { cacheCapable: false, cachePricingSignal: null };
  }
  // Keep the arguments in the validation path so malformed inputs remain a
  // low-confidence result, while unknown models stay unknown until the
  // current catalogue supplies facts.
  void provider;
  void model;
  return { cacheCapable: false, cachePricingSignal: null };
}

function sanitiseTelemetry(telemetry: RecommendationTelemetry | undefined): {
  readonly cacheHitRate: number | undefined;
  readonly sampleSize: number;
  readonly trusted: boolean;
} {
  if (telemetry === undefined) {
    return { cacheHitRate: undefined, sampleSize: 0, trusted: false };
  }
  const sampleSize =
    typeof telemetry.sampleSize === 'number' && Number.isFinite(telemetry.sampleSize)
      ? Math.max(0, Math.floor(telemetry.sampleSize))
      : 0;
  const cacheHitRate =
    typeof telemetry.cacheHitRate === 'number' && Number.isFinite(telemetry.cacheHitRate)
      ? Math.min(1, Math.max(0, telemetry.cacheHitRate))
      : undefined;
  return {
    cacheHitRate,
    sampleSize,
    trusted: cacheHitRate !== undefined && sampleSize >= TELEMETRY_MIN_SAMPLE,
  };
}

function balancedResult(
  reason: string,
  cacheHitRate: number | undefined,
  confidence: RecommendationConfidence,
): RecommendationResult {
  if (cacheHitRate !== undefined) {
    return { profile: 2, reason, confidence, cacheHitRate };
  }
  return { profile: 2, reason, confidence };
}

function cheapestResult(
  provider: string,
  cacheHitRate: number | undefined,
  savings: { readonly inputPrice: number; readonly cacheReadPrice: number } | null,
  confidence: RecommendationConfidence,
): RecommendationResult {
  const reason =
    cacheHitRate !== undefined
      ? `${provider} is hitting the cache ${(cacheHitRate * 100).toFixed(0)}% of the time — Cheapest captures the saving.`
      : `${provider}'s cache-read price is well below input — Cheapest will save money once your system prompt and tool definitions hit the cache.`;
  const base: RecommendationResult = {
    profile: 1,
    reason,
    confidence,
  };
  if (
    cacheHitRate !== undefined &&
    savings !== null &&
    savings.inputPrice > savings.cacheReadPrice
  ) {
    return {
      ...base,
      cacheHitRate,
      estimatedSavingUsdPerMillion: cacheHitRate * (savings.inputPrice - savings.cacheReadPrice),
    };
  }
  if (cacheHitRate !== undefined) {
    return { ...base, cacheHitRate };
  }
  return base;
}

export function computeRecommendation(facts: RecommendationFacts): RecommendationResult {
  const telemetry = sanitiseTelemetry(facts.telemetry);
  const signal = facts.cachePricingSignal;

  if (!facts.cacheCapable) {
    return balancedResult(
      `${facts.provider} does not support prompt caching — Balanced remains the safest default.`,
      telemetry.cacheHitRate,
      'low',
    );
  }

  if (signal === null || !signal.supplied || signal.inputPrice <= 0) {
    return balancedResult(
      `${facts.provider} supports caching but no cache-read price is catalogued — Balanced remains the safe default.`,
      telemetry.cacheHitRate,
      'medium',
    );
  }

  const ratio = signal.cacheReadPrice / signal.inputPrice;
  if (ratio >= CACHE_RATIO_THRESHOLD) {
    return balancedResult(
      `${facts.provider}'s cache-read price is not meaningfully cheaper than input — Balanced stays.`,
      telemetry.cacheHitRate,
      'medium',
    );
  }

  if (
    telemetry.trusted &&
    telemetry.cacheHitRate !== undefined &&
    telemetry.cacheHitRate < LOW_CACHE_HIT_THRESHOLD
  ) {
    return balancedResult(
      `Cache pricing on ${facts.provider} favours Cheapest, but your observed cache-hit rate is only ${(telemetry.cacheHitRate * 100).toFixed(0)}% — Balanced stays until you actually hit the cache.`,
      telemetry.cacheHitRate,
      'medium',
    );
  }

  return cheapestResult(
    facts.provider,
    telemetry.cacheHitRate,
    telemetry.cacheHitRate === undefined
      ? null
      : { inputPrice: signal.inputPrice, cacheReadPrice: signal.cacheReadPrice },
    // ADR-0136 §5.21.1: catalog-only (no trusted telemetry) → medium; trusted hit → high.
    telemetry.trusted ? 'high' : 'medium',
  );
}

export function recommendRoutingProfile(input: RecommendationInput): RecommendationResult {
  const facts = input.catalogueFacts ?? lookupProviderFacts(input.provider, input.model);
  const result = computeRecommendation({
    provider: input.provider,
    cacheCapable: facts.cacheCapable,
    cachePricingSignal: facts.cachePricingSignal,
    telemetry: input.telemetry,
  });
  try {
    getRoutingProfile(result.profile);
  } catch {
    return {
      profile: 2,
      reason: 'No catalogued signal for this provider — Balanced remains the safe default.',
      confidence: 'low',
      ...(input.telemetry?.cacheHitRate !== undefined
        ? { cacheHitRate: input.telemetry.cacheHitRate }
        : {}),
    };
  }
  return result;
}

export function isRecommendationWorthSurfacing(result: RecommendationResult): boolean {
  return result.profile !== 2;
}
