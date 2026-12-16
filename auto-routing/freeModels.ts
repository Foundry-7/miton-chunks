/**
 * Free-gateway model ranking + sibling fallback (moved from the desktop host
 * in the 2026-08-11 hardening plan so the eval-runner can replay it: the slow
 * free gateway is the direct analogue of the "provider takes minutes" class
 * of complaint).
 *
 * Defaults and retries are Pathfinder-scored against the live free catalogue —
 * never a hardcoded favourites list. When a free model returns
 * Router.Unavailable / 5xx, callers walk the remaining scored siblings and
 * surface a quiet ModelRouteNotice for each switch; only exhaustion mounts
 * the expandable failure card.
 *
 * Pure data + pure routing decisions. No I/O.
 */

import {
  resolveModelRoute,
  type ModelProfile,
  type RoutingProfilePosition,
  type TaskCategory,
} from './shared-types';
import { scoreModel } from './scoring';
import { getRoutingProfile } from './data/scoring-weights';
import { isRouterModel } from './routerModels';

/** Marker prefix for the expandable free-gateway exhaustion card. */
const FREE_GATEWAY_EXHAUSTED_PREFIX = 'miton:free-gateway-exhausted:';

export interface FreeGatewayExhaustedPayload {
  tried: readonly string[];
  rawError: string;
}

export function stripFreeModelNamespace(modelId: string): string {
  return resolveModelRoute(null, modelId)?.model ?? modelId;
}

/**
 * Optional catalogue resolver supplied by a host that owns current
 * models.dev facts.  The package remains pure and does not import a bundled
 * model snapshot merely to rank ids.
 */
export type FreeModelProfileResolver = (modelId: string) => ModelProfile | undefined;

function unknownFreeProfile(modelId: string): ModelProfile {
  return {
    provider: 'opencode-zen',
    model: modelId,
    displayName: modelId,
    providerType: 'opencode_zen',
    releaseDate: '',
    contextWindow: 0,
    maxOutput: 0,
    capabilities: {
      contextWindow: 0,
      maxOutput: 0,
      supportsTools: false,
      supportsThinking: false,
      supportsImages: false,
      supportsJsonMode: false,
      supportsPromptCache: false,
    },
    cost: {
      costPerMillionInput: 0,
      costPerMillionOutput: 0,
      costPerMillionCacheRead: 0,
      costPerMillionCacheWrite: 0,
    },
    strengths: [],
    summary: 'Current free-gateway model without a resolved catalogue row.',
    freeTier: true,
    qualityScores: {
      code: 0,
      reasoning: 0,
      speed: 0,
      instructionFollowing: 0,
    },
    qualitySources: {
      code: { userDelta: 0 },
      reasoning: { userDelta: 0 },
      speed: { userDelta: 0 },
      instructionFollowing: { userDelta: 0 },
    },
    telemetry: {
      avgLatencyMs: 0,
      avgTokensPerSecond: 0,
      calls: 0,
      errors: 0,
      stalls: 0,
      lastUpdated: new Date(0).toISOString(),
    },
    isLocal: false,
    isAvailable: true,
    lastUpdated: new Date(0).toISOString(),
    pricingKnown: false,
  };
}

function profileForFreeModelId(
  modelId: string,
  applyScores?: (profile: ModelProfile) => ModelProfile,
  resolveProfile?: FreeModelProfileResolver,
): ModelProfile {
  const bare = stripFreeModelNamespace(modelId);
  const profile = resolveProfile?.(bare) ?? unknownFreeProfile(bare);
  return applyScores ? applyScores(profile) : profile;
}

/**
 * Rank live free-catalogue ids by Pathfinder score (Free routing profile).
 * Highest score first. Tie-break: model id ascending.
 */
export function rankFreeModelsByScore(
  registryIds: readonly string[],
  category: TaskCategory = 'code_generation',
  applyScores?: (profile: ModelProfile) => ModelProfile,
  isReachable?: (profile: ModelProfile) => boolean,
  resolveProfile?: FreeModelProfileResolver,
  routingProfilePosition: RoutingProfilePosition = 1,
): string[] {
  const bareIds = [
    ...new Set(
      registryIds
        .filter((id) => !isRouterModel({ model: id }))
        .map(stripFreeModelNamespace)
        .filter((id) => id.length > 0),
    ),
  ];
  if (bareIds.length === 0) return [];
  const routingProfile = getRoutingProfile(routingProfilePosition);
  let eligibleIds = bareIds.filter((id) => {
    if (isRouterModel({ model: id })) return false;
    const profile = profileForFreeModelId(id, applyScores, resolveProfile);
    if (isRouterModel(profile)) return false;
    // Chat-loop audit (R-06): callers that hold stale registry snapshots
    // (cached decisions, seeds, discovery drift) can pass ids that are no
    // longer live. When a reachability predicate is supplied, dead models
    // never enter the ranking — the free sibling walk cannot land on them.
    if (isReachable === undefined) return true;
    return isReachable(profile);
  });
  const knownPriceIds = eligibleIds.filter((id) => {
    const profile = profileForFreeModelId(id, applyScores, resolveProfile);
    return profile.pricingKnown === true;
  });
  if ((routingProfilePosition === 0 || routingProfilePosition === 1) && knownPriceIds.length > 0) {
    eligibleIds = knownPriceIds;
  }
  return eligibleIds
    .map((id) => {
      const profile = profileForFreeModelId(id, applyScores, resolveProfile);
      const score = scoreModel(profile, category, routingProfile);
      return {
        id,
        total: score.total,
        pricingKnown: profile.pricingKnown === true,
      };
    })
    .sort(
      (a, b) =>
        b.total - a.total ||
        Number(b.pricingKnown) - Number(a.pricingKnown) ||
        a.id.localeCompare(b.id),
    )
    .map((entry) => entry.id);
}

/** Highest-scored free model in the live registry, or null when empty. */
export function pickPreferredFreeModelId(
  registryIds: readonly string[],
  category: TaskCategory = 'code_generation',
  applyScores?: (profile: ModelProfile) => ModelProfile,
  resolveProfile?: FreeModelProfileResolver,
  routingProfilePosition: RoutingProfilePosition = 1,
): string | null {
  return (
    rankFreeModelsByScore(
      registryIds,
      category,
      applyScores,
      undefined,
      resolveProfile,
      routingProfilePosition,
    )[0] ?? null
  );
}

/**
 * Next free model after failures — Pathfinder-ranked, excluding every id
 * already tried this turn.
 */
export function pickFreeSiblingModelId(
  triedModelIds: readonly string[],
  registryIds: readonly string[],
  category: TaskCategory = 'code_generation',
  applyScores?: (profile: ModelProfile) => ModelProfile,
  isReachable?: (profile: ModelProfile) => boolean,
  resolveProfile?: FreeModelProfileResolver,
  routingProfilePosition: RoutingProfilePosition = 1,
): string | null {
  const tried = new Set(triedModelIds.map(stripFreeModelNamespace));
  const remaining = rankFreeModelsByScore(
    registryIds,
    category,
    applyScores,
    isReachable,
    resolveProfile,
    routingProfilePosition,
  ).filter((id) => !tried.has(id));
  return remaining[0] ?? null;
}

/** True when the free gateway reported an unavailable / overloaded model. */
export function isFreeRouterUnavailableError(error: {
  message: string;
  status?: number;
  retryable?: boolean;
}): boolean {
  if (error.retryable === true) return true;
  if (error.status !== undefined && error.status >= 500) return true;
  return /Router\.Unavailable|HTTP 5\d\d|unavailable/i.test(error.message);
}

export function encodeFreeGatewayExhausted(payload: FreeGatewayExhaustedPayload): string {
  return `${FREE_GATEWAY_EXHAUSTED_PREFIX}${JSON.stringify({
    tried: payload.tried,
    rawError: payload.rawError,
  })}`;
}

export function parseFreeGatewayExhausted(content: string): FreeGatewayExhaustedPayload | null {
  const trimmed = content.trim();
  if (!trimmed.startsWith(FREE_GATEWAY_EXHAUSTED_PREFIX)) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed.slice(FREE_GATEWAY_EXHAUSTED_PREFIX.length));
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    if (!Array.isArray(record.tried) || typeof record.rawError !== 'string') return null;
    const tried = record.tried.filter((entry): entry is string => typeof entry === 'string');
    return { tried, rawError: record.rawError };
  } catch {
    return null;
  }
}
