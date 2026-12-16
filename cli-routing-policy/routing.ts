import {
  buildPublicScoreSnapshots,
  computeSessionMix,
  estimateQualityScores,
  getRoutingProfile,
  recommendRoutingProfile,
  route,
  routeWithFallback,
  ROUTING_PROFILES,
  type RouteCache,
  type RoutingDecision,
  type PublicScoreObservation,
} from './pathfinder-shim';
import type {
  CatalogueFactsQualityObservation,
  CrossFeedInput,
  FallbackChainEntry,
  LLMProvider,
  ModelProfile,
  ProviderModel,
  RestrictionSet,
  RoutingProfilePosition,
  SessionMixSnapshot,
  SkillSignal,
  Strength,
} from './shared-types';
import {
  loadMitonQualityObservations,
  loadModelsDevCatalogue,
  modelsDevRowsFor,
  providerModelFromRow,
} from '../catalogue-client/modelsDevCatalogue';
import { readUsageRecords, type CliUsageRecord } from './usageLedger';
import { enrichCandidates } from './cliHealth';
import { treasuryHeadroomFromUsage } from './planUsage';

export { ROUTING_PROFILES };

export function routingProfilePosition(value: string | undefined): RoutingProfilePosition | null {
  if (value === undefined) return null;
  const byNumber = Number.parseInt(value, 10);
  if (String(byNumber) === value && byNumber >= 0 && byNumber <= 4) {
    return byNumber as RoutingProfilePosition;
  }
  const profile = ROUTING_PROFILES.find(
    (candidate) => candidate.label.toLowerCase() === value.toLowerCase(),
  );
  return profile === undefined ? null : (profile.position as RoutingProfilePosition);
}

function advertisedCosts(model: ProviderModel): LivePrice {
  const withCatalogueCosts = model as ProviderModel & {
    readonly costPerMillionInput?: number;
    readonly costPerMillionOutput?: number;
    readonly costPerMillionCacheRead?: number;
    readonly costPerMillionCacheWrite?: number;
  };
  const cacheRead = model.rateCard?.cacheReadPerMillion;
  const cacheWrite = model.rateCard?.cacheWritePerMillion;
  return {
    costPerMillionInput: withCatalogueCosts.costPerMillionInput ?? model.rateCard?.inputPerMillion,
    costPerMillionOutput:
      withCatalogueCosts.costPerMillionOutput ?? model.rateCard?.outputPerMillion,
    costPerMillionCacheRead:
      withCatalogueCosts.costPerMillionCacheRead ??
      (typeof cacheRead === 'number' ? cacheRead : undefined),
    costPerMillionCacheWrite:
      withCatalogueCosts.costPerMillionCacheWrite ??
      (typeof cacheWrite === 'number' ? cacheWrite : undefined),
  };
}

function strengthsFromAdvertised(model: ProviderModel, freeTier: boolean): Strength[] {
  const strengths: Strength[] = [];
  if (model.supportsTools) strengths.push('tool_use', 'code');
  if (model.supportsThinking) strengths.push('reasoning', 'thinking');
  if (model.supportsImages) strengths.push('vision');
  if (model.supportsJsonMode) strengths.push('json_mode');
  if (model.supportsPromptCache) strengths.push('prompt_cache');
  if (model.contextWindow >= 200_000) strengths.push('long_context');
  if (freeTier) strengths.push('free');
  return strengths;
}

/** Convert catalogue/provider facts into the profile consumed by Pathfinder. */
export function modelProfileFromProviderModel(
  provider: Pick<LLMProvider, 'info'>,
  model: ProviderModel,
  family: string,
): ModelProfile {
  const isLocal = provider.info.id === 'ollama' && 'onDevice' in model && model.onDevice === true;
  const costs = advertisedCosts(model);
  const hasPublishedTokenRates =
    costs.costPerMillionInput !== undefined && costs.costPerMillionOutput !== undefined;
  const freeTier =
    hasPublishedTokenRates && costs.costPerMillionInput === 0 && costs.costPerMillionOutput === 0;
  const routingInputCost = costs.costPerMillionInput ?? 100;
  const routingOutputCost = costs.costPerMillionOutput ?? 100;
  const routingCacheReadCost = costs.costPerMillionCacheRead ?? 0;
  const routingCacheWriteCost = costs.costPerMillionCacheWrite ?? 0;
  const estimated = estimateQualityScores({
    family,
    provider: provider.info.id,
    reasoning: model.supportsThinking,
    toolCall: model.supportsTools,
    structuredOutput: model.supportsJsonMode,
  });
  return {
    provider: provider.info.id,
    model: model.id,
    displayName: model.displayName || model.id,
    providerType: provider.info.providerType,
    releaseDate: '',
    contextWindow: model.contextWindow,
    maxOutput: model.maxOutput,
    capabilities: {
      contextWindow: model.contextWindow,
      maxOutput: model.maxOutput,
      supportsTools: model.supportsTools,
      supportsImages: model.supportsImages,
      supportsThinking: model.supportsThinking,
      supportsPromptCache: model.supportsPromptCache,
      supportsJsonMode: model.supportsJsonMode,
    },
    cost: {
      costPerMillionInput: routingInputCost,
      costPerMillionOutput: routingOutputCost,
      costPerMillionCacheRead: routingCacheReadCost,
      costPerMillionCacheWrite: routingCacheWriteCost,
    },
    strengths: strengthsFromAdvertised(model, freeTier),
    summary:
      model.contextSource === 'provider-catalogue'
        ? `${model.displayName || model.id} from the models.dev catalogue.`
        : `${model.displayName || model.id} advertised by ${provider.info.name}.`,
    qualityScores: estimated,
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
    isLocal,
    isAvailable: true,
    freeTier,
    pricingKnown: hasPublishedTokenRates,
    lastUpdated: new Date().toISOString(),
  };
}

function toPublicScoreObservation(
  observation: CatalogueFactsQualityObservation,
): PublicScoreObservation {
  return {
    source: observation.source,
    sourceLabel: observation.sourceLabel,
    sourceUrl: observation.sourceUrl,
    methodologyUrl: observation.methodologyUrl,
    retrievedAt: observation.retrievedAt,
    sourceModel: observation.sourceModel,
    metric: observation.metric,
    dimension: observation.dimension,
    rawScore: observation.rawScore,
    rawScale: observation.rawScale,
    normalisedScore: observation.normalisedScore,
    sampleSize: observation.sampleSize,
    ...(observation.evidenceKind === undefined ? {} : { evidenceKind: observation.evidenceKind }),
    ...(observation.publisher === undefined ? {} : { publisher: observation.publisher }),
    ...(observation.benchmarkId === undefined ? {} : { benchmarkId: observation.benchmarkId }),
    ...(observation.benchmarkWeight === undefined
      ? {}
      : { benchmarkWeight: observation.benchmarkWeight }),
    ...(observation.indexVersion === undefined ? {} : { indexVersion: observation.indexVersion }),
    ...(observation.sourcePriority === undefined
      ? {}
      : { sourcePriority: observation.sourcePriority }),
  };
}

/** Apply signed public-score observations to every reachable CLI route. */
export function applyCatalogueQualityObservations(
  profiles: readonly ModelProfile[],
  families: ReadonlyMap<string, string>,
  observations: readonly CatalogueFactsQualityObservation[],
): ModelProfile[] {
  if (observations.length === 0 || profiles.length === 0) return [...profiles];
  const targets = profiles.map((profile) => ({
    routeKey: `${profile.provider}/${profile.model}`,
    model: profile.model,
    displayName: profile.displayName,
    family: families.get(`${profile.provider}/${profile.model}`) ?? '',
    aliases: [profile.displayName],
  }));
  const snapshots = buildPublicScoreSnapshots(
    targets,
    observations.map(toPublicScoreObservation),
    observations
      .map((observation) => observation.retrievedAt)
      .sort((left, right) => right.localeCompare(left))[0] ?? new Date(0).toISOString(),
  );
  return profiles.map((profile) => {
    const snapshot = snapshots[`${profile.provider}/${profile.model}`];
    if (snapshot === undefined) return profile;
    return {
      ...profile,
      qualityScores: snapshot.qualityScores,
      qualitySources: snapshot.qualitySources,
      scoreSnapshot: snapshot,
    };
  });
}

/**
 * Every model the provider actually advertises becomes a Pathfinder
 * candidate. The adapter's model list is authoritative for reachability;
 * models.dev supplies family metadata and any cached price overlay.
 */
async function advertisedCandidates(
  provider: LLMProvider,
  home?: string,
  qualityObservations: readonly CatalogueFactsQualityObservation[] = [],
): Promise<ModelProfile[]> {
  const advertised = provider.info.models ?? [];
  if (advertised.length === 0) return [];
  try {
    const catalogue = await loadModelsDevCatalogue({ home, refresh: false });
    const rows = modelsDevRowsFor(catalogue, provider.info.id);
    const families = new Map<string, string>();
    const profiles = advertised.map((model) => {
      const family = rows[model.id]?.family ?? '';
      const profile = modelProfileFromProviderModel(provider, model, family);
      families.set(`${profile.provider}/${profile.model}`, family);
      return profile;
    });
    return applyCatalogueQualityObservations(profiles, families, qualityObservations);
  } catch {
    const profiles = advertised.map((model) => modelProfileFromProviderModel(provider, model, ''));
    return applyCatalogueQualityObservations(profiles, new Map(), qualityObservations);
  }
}

interface LivePrice {
  readonly costPerMillionInput?: number;
  readonly costPerMillionOutput?: number;
  readonly costPerMillionCacheRead?: number;
  readonly costPerMillionCacheWrite?: number;
}

function overlayCost(profile: ModelProfile, price: LivePrice): ModelProfile {
  return {
    ...profile,
    cost: {
      ...profile.cost,
      ...(price.costPerMillionInput === undefined
        ? {}
        : { costPerMillionInput: price.costPerMillionInput }),
      ...(price.costPerMillionOutput === undefined
        ? {}
        : { costPerMillionOutput: price.costPerMillionOutput }),
      ...(price.costPerMillionCacheRead === undefined
        ? {}
        : { costPerMillionCacheRead: price.costPerMillionCacheRead }),
      ...(price.costPerMillionCacheWrite === undefined
        ? {}
        : { costPerMillionCacheWrite: price.costPerMillionCacheWrite }),
    },
  };
}

/**
 * Overlay the current models.dev catalogue prices onto candidates
 * (offline-first: cache reads only, never a network fetch at route time).
 * Provider-specific discovery may enrich an adapter before this point, but
 * route selection uses one catalogue contract for every provider.
 */
async function withLivePrices(
  candidates: readonly ModelProfile[],
  providerId: string,
  home?: string,
): Promise<ModelProfile[]> {
  try {
    const catalogue = await loadModelsDevCatalogue({ home, refresh: false });
    const rows = modelsDevRowsFor(catalogue, providerId);
    if (Object.keys(rows).length === 0) return [...candidates];
    const now = new Date().toISOString();
    return candidates.map((profile) => {
      if (providerId === 'openrouter' && profile.pricingKnown === true) return profile;
      const row = rows[profile.model];
      if (row === undefined) return profile;
      const live = providerModelFromRow(row, now);
      return overlayCost(profile, {
        costPerMillionInput: live.costPerMillionInput,
        costPerMillionOutput: live.costPerMillionOutput,
        costPerMillionCacheRead: live.costPerMillionCacheRead,
        costPerMillionCacheWrite: live.costPerMillionCacheWrite,
      });
    });
  } catch {
    // Tolerate catalogue failures — the provider-advertised rate card remains the fallback.
  }
  return [...candidates];
}

/**
 * Candidate profiles for one provider: every advertised model, with live
 * cached prices overlaid. Exported so diagnostics (`routing cascade`) share
 * the same candidate pipeline.
 */
export async function cliRoutingCandidates(
  provider: LLMProvider,
  home?: string,
): Promise<ModelProfile[]> {
  const qualityObservations = await loadMitonQualityObservations({ home, refresh: false }).catch(
    () => [],
  );
  return withLivePrices(
    await advertisedCandidates(provider, home, qualityObservations),
    provider.info.id,
    home,
  );
}

/**
 * Union of advertised catalogue candidates across every configured provider.
 * `/routing same-provider` stays on the active provider only.
 */
export async function cliRoutingCandidatesForProviders(
  providers: readonly LLMProvider[],
  home?: string,
): Promise<ModelProfile[]> {
  const qualityObservations = await loadMitonQualityObservations({ home, refresh: false }).catch(
    () => [],
  );
  const lists = await Promise.all(
    providers.map(async (provider) =>
      withLivePrices(
        await advertisedCandidates(provider, home, qualityObservations),
        provider.info.id,
        home,
      ),
    ),
  );
  const byKey = new Map<string, ModelProfile>();
  for (const list of lists) {
    for (const profile of list) {
      byKey.set(`${profile.provider}/${profile.model}`, profile);
    }
  }
  return [...byKey.values()];
}

export interface CliRouteOptions {
  readonly healthMode?: 'auto' | 'manual' | 'off';
  readonly restrictions?: RestrictionSet;
  readonly sessionMix?: SessionMixSnapshot;
  readonly cachedDecision?: RoutingDecision | null;
  readonly cooldowns?: ReadonlySet<string>;
  readonly fallbackChains?: Map<string, FallbackChainEntry[]>;
  readonly routeCache?: RouteCache;
  readonly sessionId?: string;
  /** Active plan id (config.planId) for the budget gate. */
  readonly planId?: string;
  /** Base model id used to infer the plan (falls back to the provider default). */
  readonly model?: string;
  readonly home?: string;
  /** Extra reachable providers for all-provider Pathfinder (default). */
  readonly providers?: readonly LLMProvider[];
  /** Desktop routing-scope equivalent. Default `all`. */
  readonly routingScope?: 'all' | 'same-provider';
  readonly skillSignals?: readonly SkillSignal[];
  /** Explicit base model exempt from the benchmark-score gate. */
  readonly preferredRoute?: { provider: string; model: string };
  /** Pinned model exempt from the benchmark-score gate. */
  readonly pinnedModel?: { provider: string; model: string };
}

function routingProviders(provider: LLMProvider, options: CliRouteOptions): readonly LLMProvider[] {
  if (options.routingScope === 'same-provider' || options.providers === undefined) {
    return [provider];
  }
  const byId = new Map<string, LLMProvider>();
  byId.set(provider.info.id, provider);
  for (const extra of options.providers) {
    if (!byId.has(extra.info.id)) byId.set(extra.info.id, extra);
  }
  return [...byId.values()];
}

function crossFeedFromOptions(
  options: CliRouteOptions,
  providerId: string,
  records: readonly CliUsageRecord[],
): CrossFeedInput {
  const crossFeed: CrossFeedInput = {};
  if (options.planId !== undefined && options.model !== undefined) {
    const headroom = treasuryHeadroomFromUsage(options.planId, options.model, providerId, records);
    if (headroom !== undefined) crossFeed.treasuryHeadroom = headroom;
  }
  if (options.skillSignals !== undefined && options.skillSignals.length > 0) {
    crossFeed.skillSignals = options.skillSignals;
  }
  return crossFeed;
}

/**
 * First-pass routing keeps every connected candidate, including keyed
 * zero-price rows; Pathfinder scoring then decides (Cheapest may pick a
 * free row, Economy/Balanced prefer a paid model here). The credentialless
 * Zen hold-back was retired with the tier itself (ADR-0293). Retained for
 * caller compatibility; `cliRouteWithFallback` remains the retry-on-failure
 * pass.
 */
export function excludeFreeTierWhenPaidExists(candidates: readonly ModelProfile[]): ModelProfile[] {
  return [...candidates];
}

async function buildRouteInput(
  provider: LLMProvider,
  options: CliRouteOptions,
  includeFreeTier: boolean,
): Promise<{
  candidates: ModelProfile[];
  crossFeed: CrossFeedInput;
  cooldowns: Set<string> | undefined;
} | null> {
  const providers = routingProviders(provider, options);
  const gathered = await cliRoutingCandidatesForProviders(providers, options.home);
  if (gathered.length < 2) return null;
  const candidates = includeFreeTier ? gathered : excludeFreeTierWhenPaidExists(gathered);
  const records = await readUsageRecords(options.home);
  // `auto` blends the ledger health signal into routing; `manual` computes
  // and displays the signal without letting it change routes; `off` ignores
  // it entirely (the display tables call `healthRows` themselves).
  const enriched =
    options.healthMode === 'auto' ? enrichCandidates(candidates, records) : candidates;
  return {
    candidates: enriched,
    crossFeed: crossFeedFromOptions(options, provider.info.id, records),
    cooldowns: options.cooldowns === undefined ? undefined : new Set(options.cooldowns),
  };
}

export async function routeCliPrompt(
  provider: LLMProvider,
  prompt: string,
  profile: RoutingProfilePosition,
  options: CliRouteOptions = {},
): Promise<RoutingDecision | null> {
  const input = await buildRouteInput(provider, options, false);
  if (input === null) return null;
  return route({
    userMessage: prompt,
    routingProfile: profile,
    candidates: input.candidates,
    restrictions: options.restrictions,
    requireBenchmarkScore: true,
    ...(options.preferredRoute === undefined ? {} : { preferredRoute: options.preferredRoute }),
    ...(options.pinnedModel === undefined ? {} : { pinnedModel: options.pinnedModel }),
    sessionMix: options.sessionMix,
    cachedDecision: options.cachedDecision,
    cooldowns: input.cooldowns,
    fallbackChains: options.fallbackChains,
    routeCache: options.routeCache,
    sessionId: options.sessionId,
    crossFeed: input.crossFeed,
  });
}

export async function cliRouteWithFallback(
  provider: LLMProvider,
  prompt: string,
  profile: RoutingProfilePosition,
  options: CliRouteOptions = {},
): Promise<RoutingDecision | null> {
  const input = await buildRouteInput(provider, options, true);
  if (input === null) return null;
  return routeWithFallback({
    userMessage: prompt,
    routingProfile: profile,
    candidates: input.candidates,
    restrictions: options.restrictions,
    requireBenchmarkScore: true,
    ...(options.preferredRoute === undefined ? {} : { preferredRoute: options.preferredRoute }),
    ...(options.pinnedModel === undefined ? {} : { pinnedModel: options.pinnedModel }),
    sessionMix: options.sessionMix,
    cachedDecision: options.cachedDecision,
    cooldowns: input.cooldowns,
    fallbackChains: options.fallbackChains,
    crossFeed: input.crossFeed,
  });
}

export function recommendCliProfile(provider: LLMProvider, model: string) {
  const catalogueModel = provider.info.models.find((candidate) => candidate.id === model);
  const cacheReadPrice = catalogueModel?.rateCard?.cacheReadPerMillion;
  return recommendRoutingProfile({
    provider: provider.info.id,
    model,
    catalogueFacts:
      catalogueModel === undefined
        ? undefined
        : {
            cacheCapable: catalogueModel.supportsPromptCache,
            cachePricingSignal:
              typeof cacheReadPrice !== 'number' || catalogueModel.rateCard === undefined
                ? null
                : {
                    cacheReadPrice,
                    inputPrice: catalogueModel.rateCard.inputPerMillion,
                    supplied: true,
                  },
          },
  });
}

export function routingProfileLabel(position: RoutingProfilePosition): string {
  return getRoutingProfile(position).label;
}

/**
 * ADR-0126 session mix from the CLI's own ledger rows for one session (the
 * same aggregation the `routing downshift` diagnostic reports). The CLI has
 * no treasury to derive median/effective $/M, so those snapshot fields stay
 * zero; the mix ratios drive the adaptive shift.
 */
export async function ledgerSessionMix(
  sessionId: string,
  home?: string,
): Promise<SessionMixSnapshot | null> {
  const records = await readUsageRecords(home);
  const filtered = records.filter((record) => record.sessionId === sessionId);
  if (filtered.length === 0) return null;
  const mix = computeSessionMix({
    inputTokens: filtered.reduce((sum, record) => sum + record.inputTokens, 0),
    outputTokens: filtered.reduce((sum, record) => sum + record.outputTokens, 0),
    cacheReadTokens: filtered.reduce((sum, record) => sum + record.cacheReadTokens, 0),
    cacheWriteTokens: filtered.reduce((sum, record) => sum + record.cacheWriteTokens, 0),
    sampleSize: filtered.length,
  });
  return { mix, categoryMedianUsdPerMillion: 0, effectiveUsdPerMillion: 0 };
}
