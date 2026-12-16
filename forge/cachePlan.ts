import type { CachePlan, CacheTtl, ResolvedCacheProfile, StreamParams } from './shared-types';
import type { CacheAnalysis } from './caching';

const PROMPT_LAYOUT_VERSION = 'forge-cache-layout-v2';

export interface BuildCachePlanInput {
  readonly profile: ResolvedCacheProfile;
  readonly analysis: CacheAnalysis;
  readonly toolNames: readonly string[];
  readonly toolContractFingerprint?: string;
  readonly preferredTtl?: CacheTtl;
  readonly namedResourceName?: string;
  readonly invalidationBoundary?: string;
}

/** Build the safe, provider-neutral cache plan for a prepared Forge turn. */
export function buildCachePlan(input: BuildCachePlanInput): CachePlan {
  const { profile } = input;
  const ttl = selectTtl(profile.ttlOptions, input.preferredTtl);
  const breakpoints = buildBreakpoints(input.analysis, input.toolNames.length, profile, ttl);
  const toolFingerprint =
    input.toolContractFingerprint ?? stableHash(input.toolNames.slice().sort().join('\u0000'));
  const promptCacheKey = profile.supportsPromptKey
    ? `miton:${profile.providerFamily}:${modelFamily(profile.modelId)}:${stableHash(
        `${PROMPT_LAYOUT_VERSION}:${toolFingerprint}:${input.analysis.cacheKey}`,
      )}`
    : undefined;

  const providerOptions: Record<string, unknown> = {};
  if (
    profile.cacheKind === 'model-residency' &&
    profile.providerFamily === 'ollama' &&
    profile.source === 'runtime-probe'
  ) {
    providerOptions.keep_alive = ttl === '1h' ? '1h' : '5m';
  } else if (profile.cacheKind === 'local-kv' && profile.source === 'runtime-probe') {
    if (profile.providerFamily === 'llama.cpp') providerOptions.cache_prompt = true;
    if (profile.providerFamily === 'vllm') providerOptions.prefix = true;
  }
  if (profile.providerFamily === 'openai' && ttl === '24h') {
    providerOptions.mitonPromptCacheRetention = '24h';
  }
  if (profile.supportsNamedResource && input.namedResourceName !== undefined) {
    providerOptions.geminiCachedContentName = input.namedResourceName;
  }

  return {
    profileId: profile.id,
    providerId: profile.providerId,
    modelId: profile.modelId,
    ...(promptCacheKey === undefined ? {} : { promptCacheKey }),
    breakpoints,
    providerOptions,
    ...(input.invalidationBoundary === undefined
      ? {}
      : { invalidationBoundary: input.invalidationBoundary }),
  };
}

/** Apply only fields allowed by the resolved profile to a provider request. */
export function applyCachePlan(params: StreamParams, plan: CachePlan): StreamParams {
  const { cacheControl: _legacyControls, providerOptions: existing, ...withoutControls } = params;
  const {
    mitonPromptCacheKey: _oldPromptKey,
    mitonPromptCacheRetention: _oldPromptRetention,
    mitonCacheProfileId: _oldProfileId,
    geminiCachedContentName: _oldGeminiResource,
    keep_alive: _oldKeepAlive,
    cache_prompt: _oldCachePrompt,
    prefix: _oldPrefix,
    ...safeExistingOptions
  } = existing ?? {};
  const controls = plan.breakpoints
    .filter((breakpoint) => breakpoint.ttl === '5m' || breakpoint.ttl === '1h')
    .map((breakpoint) => {
      const scope: 'tools' | 'default' = breakpoint.scope === 'tools' ? 'tools' : 'default';
      const ttl = breakpoint.ttl === '5m' || breakpoint.ttl === '1h' ? breakpoint.ttl : undefined;
      return {
        messageIndex: breakpoint.messageIndex,
        scope,
        ...(ttl === undefined ? {} : { ttl }),
      };
    });
  const mergedOptions: Record<string, unknown> = {
    ...safeExistingOptions,
    ...(plan.providerOptions ?? {}),
    ...(plan.promptCacheKey === undefined ? {} : { mitonPromptCacheKey: plan.promptCacheKey }),
  };
  return {
    ...withoutControls,
    ...(controls.length === 0 ? {} : { cacheControl: controls }),
    providerOptions: mergedOptions,
  };
}

export interface CacheWarmupInput {
  readonly profile: ResolvedCacheProfile;
  readonly plan: CachePlan;
  readonly lastActivityAtMs: number;
  readonly nowMs: number;
  readonly estimatedPrefixTokens?: number;
}

export interface CacheWarmupDecision {
  readonly shouldWarm: boolean;
  readonly ttlWindowMs: number;
  readonly nextWarmAtMs: number;
  readonly reason: 'within-ttl' | 'near-expiry' | 'unsupported' | 'below-minimum-tokens';
}

const TTL_WINDOW_MS: Readonly<Record<CacheTtl, number>> = {
  '5m': 5 * 60 * 1_000,
  '30m': 30 * 60 * 1_000,
  '1h': 60 * 60 * 1_000,
  '24h': 24 * 60 * 60 * 1_000,
  'in-memory': 5 * 60 * 1_000,
  'provider-default': 5 * 60 * 1_000,
};

/**
 * Evaluate whether an idle session's prompt cache is approaching TTL expiry
 * (between 75% and 98% of the active TTL window). The decision is
 * display-only: Pulse shows a warm hint, but Forge never sends a keepalive
 * request (background 1-token traffic would spend quota without consent).
 */
export function evaluateCacheWarmup(input: CacheWarmupInput): CacheWarmupDecision {
  const { profile, plan, lastActivityAtMs, nowMs, estimatedPrefixTokens } = input;
  if (profile.cacheKind === 'none' || profile.cacheKind === 'unknown') {
    return {
      shouldWarm: false,
      ttlWindowMs: 0,
      nextWarmAtMs: nowMs,
      reason: 'unsupported',
    };
  }
  if (
    profile.minimumCacheableTokens !== undefined &&
    estimatedPrefixTokens !== undefined &&
    estimatedPrefixTokens < profile.minimumCacheableTokens
  ) {
    return {
      shouldWarm: false,
      ttlWindowMs: 0,
      nextWarmAtMs: nowMs,
      reason: 'below-minimum-tokens',
    };
  }
  const activeTtl =
    plan.breakpoints[0]?.ttl ??
    (plan.providerOptions?.mitonPromptCacheRetention === '24h' ? '24h' : undefined) ??
    profile.ttlOptions[0] ??
    '5m';
  const ttlWindowMs = TTL_WINDOW_MS[activeTtl] ?? 5 * 60 * 1_000;
  const warmLeadRatio = 0.8;
  const nextWarmAtMs = lastActivityAtMs + Math.floor(ttlWindowMs * warmLeadRatio);
  const elapsedMs = Math.max(0, nowMs - lastActivityAtMs);
  const nearExpiry =
    elapsedMs >= Math.floor(ttlWindowMs * warmLeadRatio) && elapsedMs < ttlWindowMs;

  return {
    shouldWarm: nearExpiry,
    ttlWindowMs,
    nextWarmAtMs,
    reason: nearExpiry ? 'near-expiry' : 'within-ttl',
  };
}

/**
 * Inherit a parent run's `CachePlan` for a subagent that shares the exact same
 * provider and model route (`B7`). Retains `system` and `tools` breakpoints and
 * the shared `promptCacheKey` while dropping message-index breakpoints that
 * refer to parent-only conversation turns.
 */
export function inheritSubagentCachePlan(
  parentPlan: CachePlan,
  childRoute: { readonly providerId: string; readonly modelId: string },
): CachePlan | undefined {
  if (
    parentPlan.providerId !== childRoute.providerId ||
    parentPlan.modelId !== childRoute.modelId
  ) {
    return undefined;
  }
  return {
    ...parentPlan,
    breakpoints: parentPlan.breakpoints.filter(
      (bp) => bp.scope === 'system' || bp.scope === 'tools',
    ),
  };
}

function buildBreakpoints(
  analysis: CacheAnalysis,
  toolCount: number,
  profile: ResolvedCacheProfile,
  ttl: CacheTtl | undefined,
): CachePlan['breakpoints'] {
  if (profile.cacheKind !== 'explicit-breakpoint' || ttl === undefined) return [];
  if (
    profile.minimumCacheableTokens !== undefined &&
    analysis.estimatedCacheableTokens !== undefined &&
    analysis.estimatedCacheableTokens < profile.minimumCacheableTokens
  ) {
    return [];
  }
  const out: Array<{
    messageIndex: number;
    scope: 'system' | 'tools' | 'messages';
    ttl: CacheTtl;
  }> = [];
  if (toolCount > 0 && profile.scopes.includes('tools')) {
    out.push({ messageIndex: 0, scope: 'tools', ttl });
  }
  if (analysis.cacheSystemPrompt && profile.scopes.includes('system')) {
    out.push({ messageIndex: -1, scope: 'system', ttl });
  }
  if (profile.scopes.includes('messages')) {
    for (const position of analysis.cacheablePositions) {
      out.push({ messageIndex: position, scope: 'messages', ttl });
    }
  }
  return out;
}

function selectTtl(
  options: readonly CacheTtl[],
  preferred: CacheTtl | undefined,
): CacheTtl | undefined {
  if (preferred !== undefined && options.includes(preferred)) return preferred;
  return options[0];
}

function modelFamily(modelId: string): string {
  const slash = modelId.indexOf('/');
  return (slash === -1 ? modelId : modelId.slice(slash + 1)).split(':')[0] ?? modelId;
}

function stableHash(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(36);
}
