import type { ModelProfile, RestrictionSet } from './shared-types';
import { computeHealth, healthTier } from './health';

/**
 * Whether a route carries a public-benchmark score (Artificial Analysis,
 * LiveBench or LMArena) — not a family-baseline estimate and not a local
 * MitonEval measurement. Automatic routing only ranks models with measured
 * public evidence; family estimates and local evals cannot rank.
 */
export function hasBenchmarkScore(profile: ModelProfile): boolean {
  const evidence = profile.scoreSnapshot?.evidence ?? [];
  const publicEvidence = evidence.filter(
    (item) =>
      item.source === 'artificial-analysis' ||
      item.source === 'livebench' ||
      item.source === 'lmarena',
  );
  if (publicEvidence.length > 0) {
    // Stale evidence expires: measurements older than a year no longer
    // count as benchmark evidence for automatic ranking.
    const latestMs = Math.max(
      ...publicEvidence.map((item) => new Date(item.retrievedAt).getTime()),
    );
    if (Number.isFinite(latestMs) && latestMs <= Date.now() - 365 * 86_400_000) {
      return false;
    }
    return true;
  }
  const sources = Object.values(profile.qualitySources);
  return sources.some(
    (source) =>
      source.artificialAnalysis !== undefined ||
      source.livebench !== undefined ||
      source.lmarena !== undefined,
  );
}

/**
 * Evidence confidence for a benchmark snapshot. Prefers the snapshot's own
 * confidence; falls back to the strongest match tier present (exact 1.0,
 * alias 0.85, variant 0.7, family 0.65). Estimates score 0.
 */
export function benchmarkConfidence(profile: ModelProfile): number {
  const snapshot = profile.scoreSnapshot;
  if (snapshot === undefined) {
    return 0;
  }
  if (snapshot.evidence.length === 0) return 0;
  const snapshotConfidence = snapshot.confidence;
  if (Number.isFinite(snapshotConfidence) && snapshotConfidence > 0) {
    return Math.min(1, snapshotConfidence);
  }
  const matchWeight: Record<string, number> = {
    exact: 1,
    alias: 0.85,
    variant: 0.7,
    family: 0.65,
  };
  return Math.max(
    ...snapshot.evidence.map(
      (item) =>
        matchWeight[item.match] ??
        (item.source === 'artificial-analysis' ? 0.9 : 0.7),
    ),
  );
}

/**
 * Freshness factor for benchmark evidence. Fresh (<90 days) = 1; older
 * evidence decays towards 0.7 after a year. Estimates have no timestamp
 * and sit at the floor.
 */
export function evidenceRecencyFactor(profile: ModelProfile, nowMs = Date.now()): number {
  const snapshot = profile.scoreSnapshot;
  if (snapshot === undefined || snapshot.evidence.length === 0) return 0.7;
  let latestMs = 0;
  for (const item of snapshot.evidence) {
    const time = new Date(item.retrievedAt).getTime();
    if (Number.isFinite(time) && time > latestMs) latestMs = time;
  }
  if (latestMs === 0) return 1;
  const daysOld = Math.max(0, (nowMs - latestMs) / 86_400_000);
  return Math.max(0.7, 1 - (daysOld / 365) * 0.3);
}

/**
 * Multiplier applied to a benchmark quality score before ranking: 0.7 for
 * low-confidence, stale evidence up to 1.0 for high-confidence fresh work.
 */
export function benchmarkTrustFactor(profile: ModelProfile, nowMs = Date.now()): number {
  if (!hasBenchmarkScore(profile)) return 0;
  const confidence = benchmarkConfidence(profile);
  const recency = evidenceRecencyFactor(profile, nowMs);
  return 0.7 + 0.3 * confidence * recency;
}

/**
 * Single eligibility + health gate for chat, recovery, vision, reviewers,
 * specialists, quick actions, builds and inline completion.
 *
 * Reason strings are stable, bare codes shared by every caller.
 * Local routes are exempt from the unknown-price budget rule because
 * they have no remote egress cost.
 */
export function costPerMillionTokens(profile: ModelProfile): number {
  return profile.cost.costPerMillionInput + profile.cost.costPerMillionOutput;
}

export function passesRestrictions(
  profile: ModelProfile,
  restrictions: RestrictionSet,
): string | null {
  if (restrictions.airgapped === true && !profile.isLocal) {
    return 'air-gapped:remote-model';
  }
  if (restrictions.localOnly === true && !profile.isLocal) {
    return 'local-only';
  }
  if (restrictions.freeOnly === true && !profile.freeTier) {
    return 'free-only';
  }
  if (restrictions.mustSupportTools === true && !profile.capabilities.supportsTools) {
    return 'no-tools';
  }
  if (restrictions.mustSupportImages === true && !profile.capabilities.supportsImages) {
    return 'no-images';
  }
  if (restrictions.mustSupportThinking === true && !profile.capabilities.supportsThinking) {
    return 'no-thinking';
  }
  if (restrictions.excludeModels !== undefined && restrictions.excludeModels.length > 0) {
    const key = `${profile.provider}/${profile.model}`;
    if (restrictions.excludeModels.includes(key)) {
      return 'excluded';
    }
  }
  if (restrictions.includeModels !== undefined && restrictions.includeModels.length > 0) {
    const key = `${profile.provider}/${profile.model}`;
    if (!restrictions.includeModels.includes(key)) {
      return 'not-in-group';
    }
  }
  if (restrictions.preferredProviders !== undefined && restrictions.preferredProviders.length > 0) {
    if (!restrictions.preferredProviders.includes(profile.provider)) {
      return 'provider-not-preferred';
    }
  }
  if (restrictions.maxCostPerMillionTokens !== undefined) {
    if (profile.pricingKnown !== true && !profile.isLocal) return 'unknown-price-budget';
    if (costPerMillionTokens(profile) > restrictions.maxCostPerMillionTokens) {
      return 'over-cost-cap';
    }
  }
  return null;
}

export function isKnownUnreliable(
  profile: ModelProfile,
  persistedHealth?: ReadonlySet<string>,
): boolean {
  if (persistedHealth?.has(`${profile.provider}:${profile.model}`) === true) return true;
  const health = computeHealth(profile);
  return health.sampleSize >= 5 && healthTier(health.score) === 'unreliable';
}
