// Types/functions extracted Dec 2026 from Miton's @miton/shared and pathfinder
// so auto-routing stands alone.

export type CacheBreakpointPolicy =
  'system_only' | 'system_and_tools' | 'system_tools_last_stable_turn';

export interface CostProfile {
  readonly costPerMillionInput: number;
  readonly costPerMillionOutput: number;
  readonly costPerMillionCacheRead: number;
  readonly costPerMillionCacheWrite: number;
}

export interface CrossFeedInput {
  memoryHits?: SharedMemoryHit[];
  codexContext?: ProjectIntel;
  treasuryHeadroom?: SharedSpendHeadroom;
  providerCooldowns?: SharedCooldownEntry[];
  /** ADR-0126: Session-observed input/output/cache-read mix from the running session. */
  sessionMix?: SessionMixSnapshot;
  /** ADR-0141: Aggregated skill usage signals biasing model selection. */
  skillSignals?: readonly SkillSignal[];
}

export type EditToolDialect = 'replace' | 'apply-patch' | 'whole-file';

export interface FallbackChainEntry {
  model: string;
  provider: string;
  successCount: number;
  failureCount: number;
}

export interface HealthDailySummary {
  date: string;
  model: string;
  provider: string;
  calls: number;
  errors: number;
  stalls: number;
  avgLatencyMs: number;
  avgTps: number;
}

export interface ModelHealth {
  model: string;
  provider: string;
  score: number;
  tier: ModelHealthTier;
  breakdown: ModelHealthBreakdown;
  sampleSize: number;
  lastUpdated: string;
}

export interface ModelHealthBreakdown {
  successRate: number;
  stallFree: number;
  speed: number;
  freshness: number;
  /** Fusion cost normalised 0–1. Weight 0 — warning signal, not health factor. */
  fusionCost?: number;
}

export type ModelHealthTier = 'healthy' | 'degraded' | 'unreliable' | 'unknown';

export interface ModelNativeProfile {
  readonly toolDialect: ToolWireDialect;
  readonly thinkingMode: ThinkingMode;
  readonly defaultThinkingBudget?: number;
  readonly cacheBreakpointPolicy?: CacheBreakpointPolicy;
  readonly cacheTtl?: '5m' | '1h';
  readonly preferTools?: readonly string[];
  readonly avoidTools?: readonly string[];
  readonly defaultSkillPack?: string;
  readonly supportedKnobs?: readonly (keyof ModelKnobs)[];
  /** Seed override for the mutation primitive; absent → family heuristic → `replace`. */
  readonly editDialect?: EditToolDialect;
}

export interface ModelProfile {
  provider: string;
  model: string;
  displayName: string;
  /** Local catalogue icon identity; raw ids remain routing keys only. */
  iconKey?: string;
  providerType: ProviderType;
  releaseDate: string;
  contextWindow: number;
  maxOutput: number;
  capabilities: ModelCapabilities;
  cost: CostProfile;
  strengths: Strength[];
  summary: string;
  qualityScores: QualityScores;
  qualitySources: QualityScoreSources;
  /** False when no catalogue, public-score or telemetry evidence exists. */
  qualityKnown?: boolean;
  telemetry: TelemetrySnapshot;
  /** Latest provenance-carrying public score snapshot used by routing. */
  scoreSnapshot?: ModelScoreSnapshot;
  isLocal: boolean;
  isAvailable: boolean;
  freeTier: boolean;
  lastUpdated: string;
  /** ADR-0220 — structured native protocol facts resolved for this profile. */
  native?: ModelNativeProfile;
  /**
   * ADR-0256/0259 — decoded catalogue reasoning controls. Absent means no
   * metadata was published; `[]` means the model reasons without a control
   * Miton can drive.
   */
  reasoningOptions?: readonly ModelReasoningOption[];
  /** Generated catalogue cache profile metadata, absent for custom models. */
  cacheProfileId?: string;
  /** Whether models.dev published each cache rate; zero is still a real rate. */
  cachePricingKnown?: { readonly read: boolean; readonly write: boolean };
  /** Whether the catalogue published both token prices; zero is still a real price. */
  pricingKnown?: boolean;
  /** True when the provider chooses a hidden downstream model for this route. */
  isRouterModel?: boolean;
}

export type ProviderType =
  | 'anthropic'
  | 'openai'
  | 'gemini'
  | 'openrouter'
  | 'ollama'
  | 'opencode_go'
  | 'opencode_zen'
  | 'managed_proxy';

export interface QualityScores {
  code: number;
  reasoning: number;
  speed: number;
  instructionFollowing: number;
}

export interface RestrictionSet {
  readonly localOnly?: boolean;
  readonly freeOnly?: boolean;
  readonly airgapped?: boolean;
  readonly mustSupportTools?: boolean;
  readonly mustSupportImages?: boolean;
  readonly mustSupportThinking?: boolean;
  readonly excludeModels?: string[];
  /**
   * Allowlist of `provider/model` keys (ADR-0223). When set and non-empty, only
   * listed models pass. Empty / omitted means no allowlist restriction.
   */
  readonly includeModels?: string[];
  readonly preferredProviders?: string[];
  readonly fusionPolicy?: FusionPolicy;
  /** Max cost per million tokens (soft penalty in scoring). */
  readonly maxCostPerMillionTokens?: number;
}

export interface RouterModelIdentity {
  readonly provider?: string;
  readonly model: string;
  readonly displayName?: string;
  readonly summary?: string;
  /** Positive catalogue or user-supplied fact; `false` never suppresses detection. */
  readonly isRouterModel?: boolean;
}

export type RoutingCapability =
  | 'code'
  | 'reasoning'
  | 'vision'
  | 'tool_use'
  | 'long_context'
  | 'fast'
  | 'cheap'
  | 'structured_output';

export interface RoutingCapabilityDemand {
  readonly complexity: RoutingComplexity;
  readonly confidence: number;
  readonly preferred: readonly RoutingCapability[];
  readonly required: readonly RoutingCapability[];
  readonly signals: readonly string[];
}

export type RoutingComplexity = 'boilerplate' | 'standard' | 'demanding';

export interface RoutingDecision {
  model: string;
  provider: string;
  reason: string;
  estimatedCostPerMillionTokens: number;
  /** False when the selected route's catalogue pricing was not published. */
  pricingKnown?: boolean;
  alternativeModels: string[];
  category: TaskCategory;
  profile: number;
  /** Server tools to inject for this run (e.g. OpenRouter Fusion). */
  rawTools?: unknown[];
  /** Whether this decision differs from the previous turn's decision. */
  changed?: boolean;
  /** Total number of candidates considered (before filtering). */
  candidateCount?: number;
  /** Reasons some candidates were filtered out (human-readable). */
  filteredReasons?: string[];
  /** ID of the previous routing decision, for traceability. */
  previousDecisionId?: string;
  /** Cluster key for provider-cluster fallback (canonical model name). */
  providerCluster?: string;
  /** Matched candidate model profile details for downstream feedback loops. */
  candidate?: {
    profile: {
      contextWindow: number;
      capabilities: {
        /** Mirrors ModelCapabilities.supportsPromptCache (ADR-0219). */
        supportsPromptCache: boolean;
      };
    };
  };
  /** ADR-0141: Skill signals that influenced this routing decision. */
  skillInfluences?: SkillRoutingEvidence[];
  /** Auditable score/cost/benchmark evidence for this concrete route. */
  routingEvidence?: RoutingEvidence;
}

export interface RoutingEvidence {
  readonly selectedScore: {
    readonly total: number;
    readonly quality: number;
    readonly costEfficiency: number;
    readonly speed: number;
  };
  readonly costPerMillionTokens: number;
  /** False when route cost is unknown; a zero numeric compatibility value is not a free price. */
  readonly pricingKnown?: boolean;
  readonly qualityConfidence?: number;
  readonly qualitySources: readonly string[];
  readonly benchmarkEvidence: readonly ModelScoreEvidence[];
  readonly selectionBasis: RoutingSelectionBasis;
  readonly priceRank: number;
  readonly qualityRank: number;
  readonly candidateCount: number;
  /** Prompt-derived capability fit for the selected candidate, on a 0–10 scale. */
  readonly capabilityFit?: number;
  /** Bounded capability demand used by the shared router. */
  readonly capabilityDemand?: RoutingCapabilityDemand;
}

export interface RoutingProfile {
  readonly position: number;
  readonly label: string;
  readonly weightQuality: number;
  readonly weightCost: number;
  readonly weightSpeed: number;
  readonly preferLocal: boolean;
  readonly preferReasoning: boolean;
}

export type RoutingProfilePosition = 0 | 1 | 2 | 3 | 4;

export type RoutingSelectionBasis =
  | 'benchmark-quality'
  | 'quality-adjusted-cost'
  | 'cost-efficiency'
  | 'speed'
  | 'balanced'
  | 'pinned';

export interface RoutingWeightOverrides {
  weightQuality?: number;
  weightCost?: number;
  weightSpeed?: number;
  weightCategory?: number;
  quality?: number;
  cost?: number;
  speed?: number;
  category?: number;
}

export interface SeedModelEntry {
  readonly provider: string;
  readonly model: string;
  readonly displayName: string;
  readonly providerType: ProviderType;
  readonly releaseDate: string;
  readonly contextWindow: number;
  readonly maxOutput: number;
  readonly capabilities: ModelCapabilities;
  readonly cost: CostProfile;
  /** Whether the catalogue explicitly published the model's token rates. */
  readonly pricingKnown?: boolean;
  /** Optional provider billing multiplier, e.g. `2` for a “2x usage” model. */
  readonly usageMultiplier?: number;
  readonly strengths: Strength[];
  readonly summary: string;
  readonly freeTier?: boolean;
  readonly freeAuthType?: FreeAuthType;
  readonly freeProviderKeyPattern?: readonly string[];
  readonly freeProviderUrl?: string;
  readonly freeModelRouter?: FreeModelRouter;
  readonly freeTierLimits?: FreeTierLimitsSummary;
  readonly deprecationRisk?: DeprecationRisk;
  readonly promo?: boolean;
  /** ADR-0220 — structured native protocol facts. */
  readonly native?: ModelNativeProfile;
}

export interface SessionMixSnapshot {
  readonly mix: SessionUsageMix;
  readonly categoryMedianUsdPerMillion: number;
  readonly effectiveUsdPerMillion: number;
}

export interface SessionUsageMix {
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  readonly totalCacheReadTokens: number;
  readonly totalCacheWriteTokens: number;
  /** Number of distinct recorded turns (sample size). */
  readonly sampleSize: number;
  /** cacheReadTokens / (inputTokens + cacheReadTokens + cacheWriteTokens).
   * 0 when the denominator is 0. `inputTokens` is the uncached/miss side of
   * the provider-neutral usage contract. */
  readonly cacheHitRatio: number;
  /** outputTokens / (inputTokens + outputTokens). 0 when the denominator is 0. */
  readonly inputOutputRatio: number;
  /** ISO timestamp of the last update. */
  readonly lastUpdated: string;
}

export interface SkillRoutingEvidence {
  readonly skillId: string;
  readonly invocationCount: number;
  readonly modelMatched: boolean;
  readonly categoryMatched: boolean;
  readonly bonusApplied: number;
}

export interface SkillSignal {
  readonly skillId: string;
  readonly preferredModel?: string;
  readonly preferredCategory?: TaskCategory;
  readonly invocationCount: number;
}

export type TaskCategory =
  | 'debugging'
  | 'code_generation'
  | 'code_review'
  | 'planning'
  | 'architecture_decision'
  | 'data_analysis'
  | 'creative_writing'
  | 'research'
  | 'simple_chat'
  | 'inline_completion';

export type ThinkingMode = 'none' | 'effort' | 'budget_tokens' | 'adaptive';

export type ToolWireDialect =
  | 'anthropic_tool_use'
  | 'openai_function'
  | 'gemini_function'
  | 'ollama_native'
  | 'ollama_prompt_fence'
  | 'openrouter_passthrough';

export function isRouterModel(identity: RouterModelIdentity): boolean {
  if (identity.isRouterModel === true) return true;

  const provider = identity.provider?.trim().toLowerCase() ?? '';
  const model = identity.model.trim().toLowerCase();
  const displayName = identity.displayName?.trim() ?? '';
  const summary = identity.summary?.trim() ?? '';

  if (KNOWN_ROUTER_MODEL_IDS.has(model)) return true;
  if (isKnownProviderRoute(provider, model)) return true;
  if (ROUTER_MODEL_TOKEN.test(model)) return true;
  if (ROUTER_DISPLAY_NAME.test(displayName)) return true;

  // A catalogue description can mention the classifier which supports a
  // router without describing the model endpoint as a router itself. Require
  // request dispatch language for those classifier-shaped descriptions.
  if (ROUTER_CLASSIFIER_ONLY.test(summary) && !ROUTER_DISPATCH_SUMMARY.test(summary)) {
    return false;
  }

  return ROUTER_SUMMARY.test(summary) || ROUTER_DISPATCH_SUMMARY.test(summary);
}

export function resolveModelRoute(
  providerId: string | null | undefined,
  modelId: string,
): ModelRouteIdentity | null {
  const trimmedModel = modelId.trim();
  if (trimmedModel === '') return null;

  const trimmedProvider = providerId?.trim() ?? '';
  if (trimmedProvider !== '') {
    const provider = canonicalProviderId(trimmedProvider);
    const prefixes = new Set([trimmedProvider, provider]);
    for (const prefix of prefixes) {
      const routePrefix = `${prefix}/`;
      if (trimmedModel.startsWith(routePrefix)) {
        return { provider, model: trimmedModel.slice(routePrefix.length) };
      }
    }
    return { provider, model: trimmedModel };
  }

  const slash = trimmedModel.indexOf('/');
  if (slash <= 0 || slash >= trimmedModel.length - 1) {
    return { provider: '', model: trimmedModel };
  }
  return {
    provider: canonicalProviderId(trimmedModel.slice(0, slash)),
    model: trimmedModel.slice(slash + 1),
  };
}

export interface ProjectIntel {
  primaryLanguage: string;
  dependencyGraph: Record<string, string[]>;
  projectType: string;
}

const KNOWN_ROUTER_MODEL_IDS = new Set([
  'openrouter/auto',
  'openrouter/free',
  'openrouter/pareto-code',
  'openrouter/fusion',
]);

const ROUTER_PROVIDER_MODEL_PREFIXES = [
  { provider: 'orcarouter', prefix: 'orcarouter/' },
  { provider: 'trustedrouter', prefix: 'trustedrouter/' },
] as const;

/** A route-bearing component, not a generic mention of gateways or routing. */
const ROUTER_MODEL_TOKEN = /(?:^|[-_/:])(?:auto|router|switchyard)(?:$|[-_/:])/i;

const ROUTER_DISPLAY_NAME =
  /\b(?:auto(?:matic)?\s+model(?:\s+(?:premium|standard|basic|frontier|efficient|small|balanced))?|auto\s+router|model\s+router|free\s+models?\s+router|pareto\s+code\s+router|coding\s+router(?:\s+(?:low|medium|high|max))?|auto\s+route)\b/i;

const ROUTER_SUMMARY =
  /\b(?:automatic\s+model\s+router|(?:model|semantic|built-in|provider-managed|fan[- ]out)\s+router|(?:model|llm|agent)\s+routing\s+(?:system|library|service|layer|engine|platform)|smart[- ]routing\s+gateway|virtual\s+model\b[^.]{0,180}\brout(?:e|es|ed|ing)|(?:privacy|synthesis|speed|low[- ]cost)\s+routing\s+alias|fusion\s+panel|fan[- ]out\s+router)\b/i;

const ROUTER_DISPATCH_SUMMARY =
  /\b(?:routes?|dispatches|directs|selects)\s+(?:each|every|the)?\s*(?:request|requests|prompt|prompts)\s+(?:to|among|across)\b/i;

const ROUTER_CLASSIFIER_ONLY = /\b(?:classifier|classification|difficulty)\b/i;

function isKnownProviderRoute(provider: string, model: string): boolean {
  return ROUTER_PROVIDER_MODEL_PREFIXES.some(
    (route) => route.provider === provider && model.startsWith(route.prefix),
  );
}


export function canonicalProviderId(providerId: string): string {
  return PROVIDER_ID_ALIASES[providerId] ?? providerId;
}

const PROVIDER_ID_ALIASES: Readonly<Record<string, string>> = {
  google: 'gemini',
  'google-vertex': 'gemini',
  opencode: 'opencode-zen',
};
