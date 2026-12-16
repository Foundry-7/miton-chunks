import type {
  ModelProfile,
  TaskCategory,
  RoutingDecision,
  RestrictionSet,
  RoutingProfilePosition,
  FallbackChainEntry,
  CrossFeedInput,
  RoutingWeightOverrides,
  SessionMixSnapshot,
  RoutingEvidence,
  RoutingSelectionBasis,
  RoutingCapabilityDemand,
} from './shared-types';
import { getRoutingProfile } from './data/scoring-weights';
import { classifyTask } from './classifier';
import { computeLabPriors, shrunkEstimate } from './labPriors';
import { scoreModel } from './scoring';
import { deriveRoutingCapabilityDemand } from './capabilityDemand';
import { RouteCache } from './routeCache';
import { computeAdaptiveShift, effectiveCostPerMillionForProfile } from './adaptive';
import { getNativeProfile, nativeRoutingBias } from './nativeProfile';
import { isRouterModel } from './routerModels';
import {
  passesRestrictions,
  isKnownUnreliable,
  costPerMillionTokens,
  hasBenchmarkScore,
  benchmarkConfidence,
} from './eligibility';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RoutingOptions {
  taskCategory?: TaskCategory;
  routingProfile?: RoutingProfilePosition;
  restrictions?: RestrictionSet;
  userMessage: string;
  candidates: ModelProfile[];
  fallbackChains?: Map<string, FallbackChainEntry[]>;
  /** Previous turn's routing decision, for change detection. */
  cachedDecision?: RoutingDecision | null;
  /** Session ID, required for route cache key. */
  sessionId?: string;
  /** If set, short-circuit: use this exact (provider, model) pair. */
  pinnedModel?: { provider: string; model: string };
  /** Preferred active Auto base model; unlike a pin, scoring may choose another route. */
  preferredRoute?: { provider: string; model: string };
  /**
   * When true, automatic routing only ranks models with public-benchmark
   * evidence (AA/LiveBench/LMArena). The desktop enables this; unit tests
   * that exercise scoring logic with synthetic profiles omit it.
   */
  requireBenchmarkScore?: boolean;
  /** Full-catalogue lab priors; probationary pool uses these when supplied. */
  labPriors?: Map<string, import('./labPriors').LabPrior>;
  /**
   * Probationary wins already recorded per `provider/model` for today.
   * Capped at 3 per model per day by the caller.
   */
  probationaryWins?: Readonly<Record<string, number>>;
  /** Persisted route health keys (`provider:model`) already known to be unreliable. */
  unreliableRoutes?: ReadonlySet<string>;
  /** Route cache instance (fresh per session). */
  routeCache?: RouteCache;
  /** Provider IDs currently in cooldown (ADR-0061). Candidates from these providers are skipped. */
  cooldowns?: Set<string>;
  /** If `true`, this route is a recovery reroute after a model failure. */
  recovery?: boolean;
  /** Optional cross-feed enrichment data from other subsystems (Phase 10.7). */
  crossFeed?: CrossFeedInput;
  /** Optional routing weight overrides (Phase 10.8). */
  weightOverrides?: RoutingWeightOverrides;
  /** Optional cost comparator function to break ties (Phase 10.8). */
  compareProviders?: (
    model: string,
    providers: string[],
    catalogue: ModelProfile[],
  ) => Array<{ providerType: string; costUSD: number; deltaFromCheapest: number }>;
  /**
   * ADR-0126: Optional session-observed input/output/cache-read mix. When
   * provided, the scoring engine blends an adaptive shift on top of the
   * static profile weights. Route caching is bypassed for any decision
   * that consumed `sessionMix` because the mix changes every turn.
   */
  sessionMix?: SessionMixSnapshot;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function changedFromPrevious(
  decision: RoutingDecision,
  cached: RoutingDecision | null | undefined,
): boolean {
  if (!cached) return false;
  return (
    decision.model !== cached.model ||
    decision.provider !== cached.provider ||
    decision.category !== cached.category
  );
}

function buildRoutingEvidence(
  best: { profile: ModelProfile; score: ReturnType<typeof scoreModel> },
  scored: Array<{ profile: ModelProfile; score: ReturnType<typeof scoreModel> }>,
  selectionBasis?: RoutingSelectionBasis,
  capabilityDemand?: RoutingCapabilityDemand,
): RoutingEvidence {
  const qualityRank =
    [...scored]
      .sort((left, right) => right.score.quality - left.score.quality)
      .findIndex(
        (candidate) =>
          candidate.profile.provider === best.profile.provider &&
          candidate.profile.model === best.profile.model,
      ) + 1;
  const priced = scored.filter((candidate) => candidate.profile.pricingKnown === true);
  const priceRank =
    [...priced]
      .sort(
        (left, right) => costPerMillionTokens(left.profile) - costPerMillionTokens(right.profile),
      )
      .findIndex(
        (candidate) =>
          candidate.profile.provider === best.profile.provider &&
          candidate.profile.model === best.profile.model,
      ) + 1;
  const highestQuality = Math.max(...scored.map((candidate) => candidate.score.quality));
  const snapshot = best.profile.scoreSnapshot;
  const hasBenchmarkEvidence = (snapshot?.evidence.length ?? 0) > 0;
  const basis: RoutingSelectionBasis =
    selectionBasis ??
    (hasBenchmarkEvidence && qualityRank === 1
      ? 'benchmark-quality'
      : hasBenchmarkEvidence &&
          best.score.quality >= highestQuality - 0.5 &&
          priceRank <= qualityRank
        ? 'quality-adjusted-cost'
        : priceRank === 1
          ? 'cost-efficiency'
          : best.score.speed >= best.score.quality && priceRank > 1
            ? 'speed'
            : 'balanced');

  return {
    selectedScore: {
      total: best.score.total,
      quality: best.score.quality,
      costEfficiency: best.score.costEfficiency,
      speed: best.score.speed,
    },
    costPerMillionTokens:
      best.profile.pricingKnown === true ? costPerMillionTokens(best.profile) : 0,
    pricingKnown: best.profile.pricingKnown === true,
    ...(snapshot !== undefined ? { qualityConfidence: snapshot.confidence } : {}),
    qualitySources: [
      ...new Set((snapshot?.evidence ?? []).map((evidence) => evidence.sourceLabel)),
    ],
    benchmarkEvidence: snapshot?.evidence ?? [],
    selectionBasis: basis,
    priceRank,
    qualityRank: qualityRank > 0 ? qualityRank : 1,
    candidateCount: scored.length,
    capabilityFit: best.score.capabilityFit,
    capabilityDemand,
  };
}

function buildDecision(
  best: { profile: ModelProfile; score: ReturnType<typeof scoreModel> },
  alternatives: Array<{ profile: ModelProfile; score: ReturnType<typeof scoreModel> }>,
  category: TaskCategory,
  profilePosition: number,
  routingProfile: ReturnType<typeof getRoutingProfile>,
  extra?: {
    changed?: boolean;
    candidateCount?: number;
    filteredReasons?: string[];
    previousDecisionId?: string;
    providerCluster?: string;
    sessionMix?: SessionMixSnapshot;
    selectionBasis?: RoutingSelectionBasis;
    capabilityDemand?: RoutingCapabilityDemand;
    priceUncertainFallback?: boolean;
    preferredRoute?: { provider: string; model: string };
  },
): RoutingDecision {
  const sessionMix = extra?.sessionMix;
  const complexity = extra?.capabilityDemand?.complexity;
  const complexityLabel = complexity === undefined ? '' : `, ${complexity} demand`;
  const baseReason = `Auto-selected for ${category} task (${routingProfile.label} profile${complexityLabel})`;
  let reason = baseReason;
  let estimatedCostPerMillionTokens =
    best.profile.pricingKnown === true ? costPerMillionTokens(best.profile) : 0;

  if (sessionMix !== undefined && best.profile.pricingKnown === true) {
    estimatedCostPerMillionTokens = effectiveCostPerMillionForProfile(best.profile, sessionMix.mix);
    const shift = computeAdaptiveShift(sessionMix.mix, routingProfile);
    if (shift !== null && shift.reason.length > 0) {
      reason = `${baseReason} — ${shift.reason}`;
    }
  }

  if (best.profile.pricingKnown !== true) {
    reason = extra?.priceUncertainFallback
      ? `${reason} — catalogue pricing is unknown; kept the selected base model`
      : `${reason} — catalogue pricing is unknown`;
  }
  if (
    extra?.preferredRoute !== undefined &&
    best.profile.provider === extra.preferredRoute.provider &&
    best.profile.model === extra.preferredRoute.model &&
    !hasBenchmarkScore(best.profile)
  ) {
    reason = `${reason} — benchmark evidence is unavailable for the selected base model`;
  }

  return {
    model: best.profile.model,
    provider: best.profile.provider,
    reason,
    estimatedCostPerMillionTokens,
    pricingKnown: best.profile.pricingKnown === true,
    alternativeModels: alternatives
      .slice(0, 3)
      .map((s) => `${s.profile.provider}/${s.profile.model}`),
    category,
    profile: profilePosition,
    changed: extra?.changed,
    candidateCount: extra?.candidateCount,
    filteredReasons: extra?.filteredReasons,
    previousDecisionId: extra?.previousDecisionId,
    providerCluster: extra?.providerCluster,
    routingEvidence: buildRoutingEvidence(
      best,
      [best, ...alternatives],
      extra?.selectionBasis,
      extra?.capabilityDemand,
    ),
    candidate: {
      profile: {
        contextWindow: best.profile.contextWindow,
        capabilities: {
          supportsPromptCache: best.profile.capabilities.supportsPromptCache ?? false,
        },
      },
    },
  };
}

// ---------------------------------------------------------------------------
// route
// ---------------------------------------------------------------------------

export function route(options: RoutingOptions): RoutingDecision | null {
  const category =
    options.taskCategory ?? classifyTask(options.userMessage, options.crossFeed?.codexContext);
  const capabilityDemand = deriveRoutingCapabilityDemand(options.userMessage, category);
  const profilePosition = options.routingProfile ?? 2;
  const routingProfile = getRoutingProfile(profilePosition);
  const restrictions = options.restrictions ?? {};
  const budgetExhausted = (options.crossFeed?.treasuryHeadroom?.ratio ?? 0) >= 1;
  const exceedsExhaustedBudget = (profile: ModelProfile): boolean =>
    budgetExhausted &&
    (profile.pricingKnown !== true ||
      profile.cost.costPerMillionInput !== 0 ||
      profile.cost.costPerMillionOutput !== 0 ||
      profile.cost.costPerMillionCacheRead !== 0 ||
      profile.cost.costPerMillionCacheWrite !== 0);

  // 1. Pinned model short-circuit.
  if (options.pinnedModel) {
    const match = options.candidates.find(
      (c) =>
        c.provider === options.pinnedModel?.provider &&
        c.model === options.pinnedModel?.model &&
        c.isAvailable &&
        !isRouterModel(c),
    );
    if (match !== undefined) {
      const pinnedScore = scoreModel(
        match,
        category,
        routingProfile,
        restrictions,
        undefined,
        undefined,
        undefined,
        capabilityDemand,
      );
      const decision: RoutingDecision = {
        model: match.model,
        provider: match.provider,
        reason: `User-pinned model for ${category} task (${routingProfile.label} profile)`,
        estimatedCostPerMillionTokens: costPerMillionTokens(match),
        pricingKnown: match.pricingKnown === true,
        alternativeModels: [],
        category,
        profile: profilePosition,
        changed: changedFromPrevious(
          { model: match.model, provider: match.provider } as RoutingDecision,
          options.cachedDecision,
        ),
        candidateCount: options.candidates.length,
        filteredReasons: [],
        providerCluster: undefined,
        candidate: {
          profile: {
            contextWindow: match.contextWindow,
            capabilities: {
              supportsPromptCache: match.capabilities.supportsPromptCache ?? false,
            },
          },
        },
        routingEvidence: buildRoutingEvidence(
          { profile: match, score: pinnedScore },
          [{ profile: match, score: pinnedScore }],
          'pinned',
          capabilityDemand,
        ),
      };
      return decision;
    }
  }

  // 2. Consult route cache. ADR-0126: bypass the cache when a session
  // mix is supplied — the mix changes every turn so any cached decision
  // would be stale by definition. ADR-0141: also bypass when skill
  // signals are present — they change as the user invokes skills.
  // Weight overrides, fallback chains and exhausted budgets are outside the
  // cache key. An exhausted budget also changes which alternatives are safe.
  const hasSkillSignals =
    options.crossFeed?.skillSignals !== undefined && options.crossFeed.skillSignals.length > 0;
  const hasWeightOverrides =
    options.weightOverrides !== undefined &&
    (options.weightOverrides.weightQuality !== undefined ||
      options.weightOverrides.weightCost !== undefined ||
      options.weightOverrides.weightSpeed !== undefined ||
      options.weightOverrides.quality !== undefined ||
      options.weightOverrides.cost !== undefined ||
      options.weightOverrides.speed !== undefined);
  const hasFallbackChains =
    options.fallbackChains !== undefined &&
    [...options.fallbackChains.values()].some((chain) => chain.length > 0);
  const cacheBypass = hasWeightOverrides || hasFallbackChains || budgetExhausted;
  if (
    options.routeCache &&
    options.sessionId &&
    options.preferredRoute === undefined &&
    (options.unreliableRoutes?.size ?? 0) === 0 &&
    options.sessionMix === undefined &&
    !hasSkillSignals &&
    !cacheBypass
  ) {
    const cacheKey = RouteCache.buildKey({
      category,
      profile: profilePosition,
      restrictions,
      candidates: options.candidates,
      sessionId: options.sessionId,
      capabilityDemand,
    });
    const cached = options.routeCache.get(cacheKey);
    if (cached) {
      const cachedProfile = options.candidates.find(
        (candidate) => candidate.provider === cached.provider && candidate.model === cached.model,
      );
      const cachedBlocked =
        cachedProfile === undefined ||
        isRouterModel(cachedProfile) ||
        !cachedProfile.isAvailable ||
        isKnownUnreliable(cachedProfile, options.unreliableRoutes) ||
        (options.cooldowns?.has(cachedProfile.provider) ?? false) ||
        passesRestrictions(cachedProfile, restrictions) !== null ||
        (options.requireBenchmarkScore === true && !hasBenchmarkScore(cachedProfile));
      if (!cachedBlocked) return cached;
    }
  }

  // 3. Filter candidates by restrictions and cooldowns.
  const filteredReasons: string[] = [];
  const eligible: ModelProfile[] = [];
  const probationaryPool: ModelProfile[] = [];
  const cooldowns = options.cooldowns;
  for (const profile of options.candidates) {
    if (isRouterModel(profile)) {
      filteredReasons.push(`router-model:${profile.provider}/${profile.model}`);
      continue;
    }
    if (!profile.isAvailable) {
      filteredReasons.push(`unavailable:${profile.provider}/${profile.model}`);
      continue;
    }
    if (isKnownUnreliable(profile, options.unreliableRoutes)) {
      filteredReasons.push(`unreliable:${profile.provider}/${profile.model}`);
      continue;
    }
    if (exceedsExhaustedBudget(profile)) {
      filteredReasons.push(`budget-exhausted:${profile.provider}/${profile.model}`);
      continue;
    }
    if (cooldowns && cooldowns.size > 0 && cooldowns.has(profile.provider)) {
      filteredReasons.push(`cooldown:${profile.provider}:${profile.model}`);
      continue;
    }
    const blockReason = passesRestrictions(profile, restrictions);
    if (blockReason) {
      filteredReasons.push(`${blockReason}:${profile.provider}/${profile.model}`);
      continue;
    }
    // Automatic routing only ranks models with public-benchmark evidence.
    // A route without a benchmark score cannot be ranked, so it stays out
    // of the auto pool until scored. The user's base model (preferredRoute)
    // is exempt: an explicit selection must remain usable even unscored.
    const isPreferredBase =
      options.preferredRoute !== undefined &&
      profile.provider === options.preferredRoute.provider &&
      profile.model === options.preferredRoute.model;
    if (options.requireBenchmarkScore === true && !isPreferredBase && !hasBenchmarkScore(profile)) {
      filteredReasons.push(`missing-benchmark-score:${profile.provider}/${profile.model}`);
      probationaryPool.push(profile);
      continue;
    }
    eligible.push(profile);
  }

  // Probationary pool: a new model from a well-scored lab may gather live
  // telemetry without displacing benchmarked incumbents. At most one
  // probationary candidate (the strongest lab prior) joins the auto pool;
  // its quality is the shrunk lab prior, never an estimate pretending to
  // be measured evidence.
  if (probationaryPool.length > 0 && options.requireBenchmarkScore === true) {
    const priors = options.labPriors ?? computeLabPriors(eligible);
    let bestProbationary: ModelProfile | undefined;
    let bestPriorMean = -Infinity;
    for (const profile of probationaryPool) {
      const prior = priors.get(
        profile.provider
          .trim()
          .toLocaleLowerCase()
          .replace(/[\s_-]+/g, '-'),
      );
      if (prior === undefined || prior.support < 1 || prior.meanTrust < 0.8) continue;
      const winsKey = `${profile.provider}/${profile.model}`;
      if ((options.probationaryWins?.[winsKey] ?? 0) >= 3) continue;
      const mean =
        ((prior.scores.code + prior.scores.reasoning + prior.scores.instructionFollowing) / 3) *
        prior.meanTrust;
      if (mean > bestPriorMean) {
        bestPriorMean = mean;
        bestProbationary = profile;
      }
    }
    if (bestProbationary !== undefined) {
      const prior = priors.get(
        bestProbationary.provider
          .trim()
          .toLocaleLowerCase()
          .replace(/[\s_-]+/g, '-'),
      );
      if (prior !== undefined) {
        eligible.push({
          ...bestProbationary,
          qualityScores: shrunkEstimate(
            prior.scores,
            {
              toolCall: bestProbationary.capabilities.supportsTools,
              reasoning: bestProbationary.capabilities.supportsThinking,
              structuredOutput: bestProbationary.capabilities.supportsJsonMode,
            },
            5.5,
          ),
        });
      }
    }
  }

  if (eligible.length === 0) {
    return null;
  }

  // Economy and Cheapest rank only candidates whose current catalogue gives
  // both token prices when any such route survives the hard constraints. If
  // pricing is unknown for every eligible route, keep the user's selected
  // base model when it is eligible and disclose the uncertainty in the
  // decision. This is deliberately soft: no modal blocks the turn.
  // The user's explicitly selected base model (preferredRoute) is never
  // silently dropped for unknown pricing: it stays in the ranking pool so
  // the decision can disclose why it did or did not win instead of masking
  // the override behind a filter.
  const priceSensitive = profilePosition === 0 || profilePosition === 1;
  const knownPriceCandidates = eligible.filter((candidate) => candidate.pricingKnown === true);
  let priceUncertainFallback = false;
  let rankingCandidates = eligible;
  if (priceSensitive && knownPriceCandidates.length > 0) {
    const knownPriceKeys = new Set(
      knownPriceCandidates.map((candidate) => `${candidate.provider}/${candidate.model}`),
    );
    const preferredKey =
      options.preferredRoute === undefined
        ? undefined
        : `${options.preferredRoute.provider}/${options.preferredRoute.model}`;
    const preferredEligible =
      preferredKey !== undefined &&
      eligible.some((candidate) => `${candidate.provider}/${candidate.model}` === preferredKey);
    for (const candidate of eligible) {
      const key = `${candidate.provider}/${candidate.model}`;
      if (!knownPriceKeys.has(key) && key !== preferredKey) {
        filteredReasons.push(`unknown-price:${candidate.provider}/${candidate.model}`);
      }
    }
    rankingCandidates = preferredEligible
      ? eligible.filter(
          (candidate) =>
            knownPriceKeys.has(`${candidate.provider}/${candidate.model}`) ||
            `${candidate.provider}/${candidate.model}` === preferredKey,
        )
      : knownPriceCandidates;
  } else if (priceSensitive) {
    priceUncertainFallback = true;
    const preferred = options.preferredRoute
      ? eligible.find(
          (candidate) =>
            candidate.provider === options.preferredRoute?.provider &&
            candidate.model === options.preferredRoute?.model,
        )
      : undefined;
    if (preferred !== undefined) rankingCandidates = [preferred];
  }

  // 4. Per-provider-cluster fallback ordering.
  // Primary sort: same (provider, model) already preferred by fallback chain.
  // Then score by model.
  const fallbackChain = options.fallbackChains?.get(category);
  const fallbackOrder =
    fallbackChain && fallbackChain.length > 0
      ? new Map(fallbackChain.map((e, i) => [`${e.provider}/${e.model}`, i]))
      : null;

  const scored = rankingCandidates
    .map((profile) => {
      const score = scoreModel(
        profile,
        category,
        routingProfile,
        restrictions,
        options.crossFeed,
        options.weightOverrides,
        options.sessionMix,
        capabilityDemand,
      );
      const native = getNativeProfile(profile);
      const bias = nativeRoutingBias({
        native,
        needsTools: restrictions.mustSupportTools === true,
        needsThinking:
          restrictions.mustSupportThinking === true ||
          category === 'architecture_decision' ||
          category === 'planning',
      });
      const preferredBoost =
        options.preferredRoute === undefined
          ? 0
          : profile.provider === options.preferredRoute.provider &&
              profile.model === options.preferredRoute.model
            ? 1.25
            : profile.provider === options.preferredRoute.provider
              ? 0.25
              : 0;
      return {
        profile,
        score:
          bias > 0 || preferredBoost > 0
            ? { ...score, total: score.total + bias + preferredBoost }
            : score,
        fallbackRank:
          fallbackOrder?.get(`${profile.provider}/${profile.model}`) ?? Number.MAX_SAFE_INTEGER,
      };
    })
    .sort((a, b) => {
      if (Math.abs(b.score.total - a.score.total) < 1e-9) {
        const aHasKnownPrice = a.profile.pricingKnown === true;
        const bHasKnownPrice = b.profile.pricingKnown === true;
        // Unknown rates must not win a score tie by entering the cost
        // comparison as zero. Keep known-price routes ahead of unknown ones.
        if (aHasKnownPrice !== bHasKnownPrice) return aHasKnownPrice ? -1 : 1;
        // Evidence quality breaks ties before history or price: a
        // high-confidence fresh measurement is more trustworthy than a
        // low-confidence stale one at the same total.
        const confidenceDelta = benchmarkConfidence(a.profile) - benchmarkConfidence(b.profile);
        if (Math.abs(confidenceDelta) > 1e-9) return confidenceDelta;
        const contextDelta = b.profile.contextWindow - a.profile.contextWindow;
        if (contextDelta !== 0) return contextDelta;
        // History is a reliability tie-breaker only; it never replaces the
        // user's active profile's ranking.
        if (fallbackOrder && a.fallbackRank !== b.fallbackRank) {
          return a.fallbackRank - b.fallbackRank;
        }
        // Tie in score. Let's break tie using compareProviders for same-model different-providers
        if (aHasKnownPrice && a.profile.model === b.profile.model && options.compareProviders) {
          const comparisons = options.compareProviders(
            a.profile.model,
            [a.profile.provider, b.profile.provider],
            options.candidates,
          );
          const aComp = comparisons.find((c) => c.providerType === a.profile.provider);
          const bComp = comparisons.find((c) => c.providerType === b.profile.provider);
          if (aComp && bComp) {
            return aComp.costUSD - bComp.costUSD;
          }
        }
        // ADR-0126: when a session mix is supplied, prefer the model
        // with the lower *effective* $/M tokens so cache-friendly
        // pricing wins ties.
        if (aHasKnownPrice && options.sessionMix !== undefined) {
          const aEff = effectiveCostPerMillionForProfile(a.profile, options.sessionMix.mix);
          const bEff = effectiveCostPerMillionForProfile(b.profile, options.sessionMix.mix);
          return aEff - bEff;
        }
        // Known costs can break equal scores; unknown costs remain neutral.
        if (aHasKnownPrice) {
          return costPerMillionTokens(a.profile) - costPerMillionTokens(b.profile);
        }
        return `${a.profile.provider}/${a.profile.model}`.localeCompare(
          `${b.profile.provider}/${b.profile.model}`,
          'en-AU',
        );
      }
      return b.score.total - a.score.total;
    });

  const best = scored[0];
  if (best === undefined) {
    return null;
  }

  const decision = buildDecision(best, scored.slice(1), category, profilePosition, routingProfile, {
    changed: changedFromPrevious(
      { model: best.profile.model, provider: best.profile.provider } as RoutingDecision,
      options.cachedDecision,
    ),
    candidateCount: options.candidates.length,
    filteredReasons: filteredReasons.length > 0 ? filteredReasons : undefined,
    sessionMix: options.sessionMix,
    capabilityDemand,
    priceUncertainFallback:
      priceUncertainFallback &&
      options.preferredRoute !== undefined &&
      best.profile.provider === options.preferredRoute.provider &&
      best.profile.model === options.preferredRoute.model,
    ...(options.preferredRoute === undefined ? {} : { preferredRoute: options.preferredRoute }),
  });

  if (best.score.skillInfluences.length > 0) {
    decision.skillInfluences = [...best.score.skillInfluences];
  }

  // 5. Store in route cache. ADR-0126: only cache decisions that did
  // not consume a session mix; the mix changes every turn so cache hits
  // would be misleading. ADR-0141: also skip caching skill-influenced
  // decisions. The same cache bypass applies on writes to preserve the
  // original ranking and alternatives when headroom becomes available again.
  if (
    options.routeCache &&
    options.sessionId &&
    options.preferredRoute === undefined &&
    (options.unreliableRoutes?.size ?? 0) === 0 &&
    options.sessionMix === undefined &&
    !hasSkillSignals &&
    !cacheBypass
  ) {
    const cacheKey = RouteCache.buildKey({
      category,
      profile: profilePosition,
      restrictions,
      candidates: options.candidates,
      sessionId: options.sessionId,
      capabilityDemand,
    });
    options.routeCache.set(cacheKey, decision);
  }

  return decision;
}

// ---------------------------------------------------------------------------
// routeWithFallback
// ---------------------------------------------------------------------------

/**
 * Single-decision routing with an ordered fallback chain.
 * The primary is `model`/`provider`; the next-best eligible routes under
 * the same hard constraints are `alternativeModels` (up to 3). This is
 * not a retry loop — exclusion of a failed route is the caller's job
 * (see `selectFallback` and the desktop recovery path), which supplies
 * it via `restrictions.excludeModels`.
 */
export function routeWithFallback(options: RoutingOptions): RoutingDecision | null {
  return route(options);
}
