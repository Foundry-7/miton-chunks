/**
 * Forgemind — Forge's orchestrator class.
 *
 * Wraps the three optimisers (caching, condensation, compression) behind
 * a single `optimise()` method that the agent runtime calls before each
 * provider invocation. The mind records every pass it ran so the UI can
 * surface "Forge saved 1,240 tokens" in Pulse.
 */

import type {
  Message,
  StreamParams,
  TokenUsage,
  RoutingDecision,
  SharedSpendHeadroom,
  TaskCategory,
  ResolvedCacheProfile,
} from './shared-types';
import { analyseCacheability, withCacheDirectives, type CacheAnalysis } from './caching';
import {
  compress,
  condense,
  compressSystemPromptPreservingCore,
  getRecentTurnsBudget,
  baselineRecentTurns,
  SYSTEM_PROMPT_MAX_LINES,
  collectProtectedUserMessages,
  condenseWithSummary,
  type CompressionResult,
} from './condenser';
import { estimateContextCost, estimateTokens } from './tokens';
import {
  classifyPressure,
  DEFAULT_THRESHOLDS,
  remainingBudget,
  type PressureLevel,
  type PressureThresholds,
} from './limits';
import type { CategoryCondenserThreshold } from './data/condenser-thresholds';
import { DEFAULT_OLLAMA_KEEP_ALIVE, type LocalCacheSupport } from './localCache';
import {
  applyCachePlan,
  buildCachePlan,
  evaluateCacheWarmup,
  inheritSubagentCachePlan,
  type BuildCachePlanInput,
  type CacheWarmupDecision,
} from './cachePlan';

/** ADR-0219 Phase 5.30.4 — why the session prefix fingerprint last churned. */
export type CacheChurnReason =
  'mode_change' | 'tools_changed' | 'persona_changed' | 'condense' | 'volatile_leak' | 'none';

export interface ForgemindOptions {
  readonly thresholds?: PressureThresholds;
  /** Run the bounded conversation condensation pass on every turn. */
  readonly condenseEveryTurn?: boolean;
  /** Optional small-model condenser used by `optimiseAsync()`. */
  readonly factPreservingCondenser?: FactPreservingCondenser;
}

/**
 * Host seam for a small model. Forge remains provider-neutral; the desktop
 * and CLI choose a reachable fast model and adapt its streaming protocol to
 * this one-shot summary contract.
 */
export interface FactPreservingCondenser {
  summarise(input: {
    readonly messages: readonly Message[];
    readonly keepRecent: number;
    readonly protectedUserMessages: readonly string[];
    readonly maxSummaryChars: number;
    readonly category?: TaskCategory;
    readonly signal?: AbortSignal;
  }): Promise<string>;
}

export interface OptimiseInput {
  readonly params: StreamParams;
  readonly contextWindow: number;
  readonly toolCount: number;
  /**
   * Phase 8 (28d): when set > 0, the forge is more conservative with
   * condensation — active project milestones mean the agent needs more
   * context to work toward goals.
   */
  readonly activeMilestoneCount?: number;
  /** Resolved provider capability; absent keeps the legacy Forge-only path. */
  readonly cacheProfile?: ResolvedCacheProfile;
  readonly toolContractFingerprint?: string;
  readonly preferredCacheTtl?: import('./shared-types').CacheTtl;
  readonly namedCacheResource?: string;
}

export interface OptimiseResult {
  readonly params: StreamParams;
  readonly analysis: CacheAnalysis;
  readonly cachePlan?: import('./shared-types').CachePlan;
  readonly compression: CompressionResult | null;
  readonly pressure: PressureLevel;
  readonly removedTokens: number;
  readonly cacheReadSavingsRatio: number;
  /** True when the per-turn condensation pass was evaluated. */
  readonly condensationRun: boolean;
  /** True when that pass rewrote the message history. */
  readonly condensationChanged: boolean;
  /** Which summary source was used for this provider preparation. */
  readonly condenserMode: 'model' | 'deterministic' | 'disabled';
}

/**
 * Phase 5.15 (ADR-0131) — pipeline-shaped overrides forwarded from the
 * desktop settings store. `enabled` is the global kill-switch; `aggressive`
 * tightens thresholds (512-byte base64 floor, dedup `keepRecent: 0`).
 *
 * The optional `dedupeOptions` / `shrinkOptions` are passthrough fields for
 * callers that want explicit per-pass thresholds (the desktop settings
 * panel uses just the two boolean flags; tests use the full shape). When
 * `null` / `undefined`, the pipeline defaults to enabled + non-aggressive.
 */
export interface PayloadShrinkSettings {
  readonly enabled?: boolean;
  readonly aggressive?: boolean;
  readonly dedupeOptions?: { readonly keepRecent?: number };
  readonly shrinkOptions?: { readonly minBase64Bytes?: number };
  /**
   * Phase 5.19 (ADR-0134) — per-category condenser thresholds sourced from
   * `useSettingsStore.taskCondenserOverrides`. Forwarded to `condense()` /
   * `compress()` so the user's per-category overrides win over the default
   * heuristic table without requiring a fork of the renderer.
   */
  readonly taskCondenserOverrides?: Readonly<
    Partial<Record<TaskCategory, CategoryCondenserThreshold>>
  >;
}

export interface ForgemindReport {
  readonly calls: number;
  /** Number of provider-turn preparations that evaluated condensation. */
  readonly condensationRuns: number;
  readonly condensedCount: number;
  readonly strippedCount: number;
  readonly trimmedSystemCount: number;
  readonly cacheHitsEstimate: number;
  readonly totalTokensSaved: number;
  /** ADR-0022: Hash of the current static-context block, or `null` when not set. */
  readonly staticContextHash: string | null;
  /** ADR-0022: Number of consecutive optimise() calls where the static context hash was unchanged (warm-cache turns). */
  readonly staticContextCacheHits: number;
  /**
   * Phase 5.15 — number of `role: 'tool'` messages rewritten to a
   * back-reference placeholder across all `optimise()` calls since the last
   * `reset()`. Surfaced in `StatusBar`'s Stats tooltip as "deduped M tool
   * results".
   */
  readonly deduplicatedCount: number;
  /**
   * Phase 5.15 — number of opaque base64 / data-URL payload runs replaced
   * with a digest-bearing placeholder across all `optimise()` calls since the
   * last `reset()`. Surfaced in the tooltip as "shrunk N base64 payloads".
   */
  readonly shrunkPayloadsCount: number;
  /**
   * Phase 5.15 — sum of opaque bytes replaced across all `optimise()` calls
   * since the last `reset()`. Surfaced in the tooltip as "removed K bytes".
   */
  readonly removedBytesCount: number;
  /**
   * Phase 5.19 (ADR-0134) — the routing category that won in the most
   * recent `optimise()` call (`routingDecision?.category`), or `null` when
   * the caller did not pass a routing decision. Surfaced in the Stats
   * tooltip as "_Task category: debug_". Stays `null` for the lifetime of
   * the process until a routing decision is consumed — a quiet session
   * leaves the badge compact.
   */
  readonly categoryApplied: TaskCategory | null;
  /**
   * Phase 5.19 (ADR-0134) — the effective `recentTurns` count derived from
   * the per-category table for the most recent `optimise()` call, or
   * `null` when no category was threaded through (a calm pass-through
   * also leaves this `null`).
   */
  readonly categoryRecentTurnsBudget: number | null;
  /**
   * Phase 5.23 (ADR-0138) — rolling local KV-cache hit rate in `[0, 1]`, or
   * `0` when no local cache telemetry has been recorded. Surfaced in Model
   * Use / Pulse as "Local cache hit rate: N%".
   */
  readonly localCacheHitRate: number;
  /** Phase 5.23 — cumulative local cache-read token estimate. */
  readonly localCacheReadTokens: number;
  /** Phase 5.23 — cumulative local cache-write token estimate. */
  readonly localCacheWriteTokens: number;
  /**
   * ADR-0219 Phase 5.30.3 — djb2 fingerprint of mode + persona + sorted
   * tool names, or `null` before the first `pinPrefix()` call.
   */
  readonly prefixFingerprint: string | null;
  /**
   * ADR-0219 Phase 5.30.4 — reason the prefix last churned
   * (`none` until the first material change).
   */
  readonly lastChurnReason: CacheChurnReason;
  /**
   * ADR-0219 — `cacheReadTokens / (inputTokens + cacheReadTokens)` from the
   * most recent `recordUsage()` call, or `0` when none recorded.
   */
  readonly cacheHitRatio: number;
  /**
   * Cache-warmup signal from `evaluateWarmup()`: true when the prompt
   * cache is approaching TTL expiry. Pulse renders this as a "warm
   * cache recommended" hint — the helper itself never sends traffic.
   */
  readonly warmupRecommended: boolean;
  readonly warmupExpiresInMs: number;
}

export class Forgemind {
  private readonly thresholds: PressureThresholds;
  private readonly condenseEveryTurn: boolean;
  private readonly factPreservingCondenser: FactPreservingCondenser | undefined;
  private calls = 0;
  private condensationRuns = 0;
  private condensedCount = 0;
  private strippedCount = 0;
  private trimmedSystemCount = 0;
  private cacheHitsEstimate = 0;
  private totalTokensSaved = 0;
  // Phase 5.15 (ADR-0131) — three new counters rolled up from
  // `compress().summary`. Each `optimise()` call increments them from the
  // compression result; `reset()` zeroes them.
  private deduplicatedCount = 0;
  private shrunkPayloadsCount = 0;
  private removedBytesCount = 0;
  // Phase 5.19 (ADR-0134) — per-category condenser threading. Each
  // `optimise()` call refreshes the most-recent category (if a routing
  // decision was provided) and the recent-turns budget derived from the
  // per-category table; `reset()` returns both to `null` so a freshly
  // reset session doesn't lie about its category.
  private categoryApplied: TaskCategory | null = null;
  private categoryRecentTurnsBudget: number | null = null;

  // Phase 5.23 (ADR-0138) — local-provider KV-cache.
  private localCacheSupport: LocalCacheSupport | null = null;
  private localCacheReadTokens = 0;
  private localCacheWriteTokens = 0;
  private localCacheTurns = 0;

  // ADR-0022 / ADR-0219: Stable prefix + volatile tail (hash covers both).
  private stableStaticContext: string | null = null;
  private volatileStaticContext: string | null = null;
  private staticContextHash: string | null = null;
  private staticContextCacheHits = 0;

  // ADR-0219 Phase 5.30.3–5.30.4 — session prefix pin + churn reason.
  private prefixFingerprint: string | null = null;
  private lastChurnReason: CacheChurnReason = 'none';
  private pinnedMode: string | null = null;
  private pinnedPersona: string | null = null;
  private pinnedToolNamesKey: string | null = null;
  private lastCacheHitRatio = 0;
  private lastCacheProfile: ResolvedCacheProfile | null = null;
  private lastCachePlan: import('./shared-types').CachePlan | null = null;
  private lastActivityAtMs = 0;

  constructor(options: ForgemindOptions = {}) {
    this.thresholds = options.thresholds ?? DEFAULT_THRESHOLDS;
    this.condenseEveryTurn = options.condenseEveryTurn ?? true;
    this.factPreservingCondenser = options.factPreservingCondenser;
  }

  /**
   * Set or update the static-context split that Forge uses on every provider
   * call. Stable is prepended to the system prompt (cacheable prefix);
   * volatile is forwarded via `providerOptions.mitonVolatileTail`.
   *
   * When the new hash matches the previous one, the static context is
   * considered a cache hit (the provider can serve the stable prefix from
   * its prefix cache).
   *
   * @param stable  — session/project block (from `composeStableStaticContext`).
   * @param volatile — health/surface/route/echo tail (from `composeVolatileStaticContext`).
   * @param hash    — hash covering stable + volatile (from `composeAndHashStaticContext`).
   */
  setStaticContext(stable: string, volatile: string, hash: string): void {
    const isWarm = this.staticContextHash === hash;
    this.stableStaticContext = stable;
    this.volatileStaticContext = volatile;
    this.staticContextHash = hash;
    // Reset cache-hit counter on a cold miss; increment on a warm hit.
    this.staticContextCacheHits = isWarm ? this.staticContextCacheHits + 1 : 0;
  }

  /**
   * ADR-0219 Phase 5.30.3 — pin the session prefix fingerprint from mode,
   * persona, and sorted tool names. First pin is a no-churn baseline; a
   * later change records the churn reason and resets warm-hit counters.
   */
  pinPrefix(input: {
    systemCore: string;
    toolNames: readonly string[];
    mode: string;
    persona?: string;
  }): { fingerprint: string; churned: boolean; reason: CacheChurnReason } {
    // Prompt/tool audit (P-09): hash the prompt text itself, not proxies for
    // it. This used to `void input.systemCore` and fingerprint only mode,
    // persona and tool names, on the theory that the core was too large to
    // hash cheaply. But the provider cache keys on the literal prefix, so a
    // prompt whose text changed while mode and tools stayed put produced a
    // real cache miss reported as `churned: false` — the metric said the
    // prefix was stable precisely when it was not. `djb2Fingerprint` is a
    // single pass over the string; the cost is nothing against a cache miss
    // measured in thousands of input tokens.
    const sortedTools = [...input.toolNames].sort().join(',');
    const persona = input.persona ?? '';
    const fingerprint = djb2Fingerprint(
      `${input.mode}|${persona}|${sortedTools}|${input.systemCore}`,
    );

    if (this.prefixFingerprint === null) {
      this.prefixFingerprint = fingerprint;
      this.pinnedMode = input.mode;
      this.pinnedPersona = persona;
      this.pinnedToolNamesKey = sortedTools;
      this.lastChurnReason = 'none';
      return { fingerprint, churned: false, reason: 'none' };
    }

    if (fingerprint === this.prefixFingerprint) {
      return { fingerprint, churned: false, reason: 'none' };
    }

    let reason: CacheChurnReason = 'none';
    if (this.pinnedToolNamesKey !== sortedTools) {
      reason = 'tools_changed';
    } else if (this.pinnedMode !== input.mode) {
      reason = 'mode_change';
    } else if (this.pinnedPersona !== persona) {
      reason = 'persona_changed';
    } else {
      // Mode, persona and tools all held, so the churn came from the prompt
      // text — per-turn content that reached the cached prefix instead of
      // riding the volatile tail. That is exactly what `volatile_leak` names,
      // and until the fingerprint covered the core it could never be reported.
      reason = 'volatile_leak';
    }

    this.prefixFingerprint = fingerprint;
    this.pinnedMode = input.mode;
    this.pinnedPersona = persona;
    this.pinnedToolNamesKey = sortedTools;
    this.lastChurnReason = reason;
    this.staticContextCacheHits = 0;
    return { fingerprint, churned: true, reason };
  }

  /**
   * Phase 5.23 — record the result of `probeLocalCacheSupport` for the active
   * local provider. Called once at adapter registration (non-blocking).
   */
  setLocalCacheSupport(support: LocalCacheSupport): void {
    this.localCacheSupport = support;
  }

  getLocalCacheSupport(): LocalCacheSupport | null {
    return this.localCacheSupport;
  }

  /** Phase 5.32.4 — read the stable/volatile split for Aperture breakdown. */
  getStaticContextParts(): { stable: string | null; volatile: string | null } {
    return {
      stable: this.stableStaticContext,
      volatile: this.volatileStaticContext,
    };
  }

  /** Phase 5.32.4 — drop Gnosis/static context for the next provider call. */
  clearStaticContext(): void {
    this.stableStaticContext = null;
    this.volatileStaticContext = null;
    this.staticContextHash = null;
    this.staticContextCacheHits = 0;
  }

  /**
   * Analyse current context pressure for the given input.
   */
  inspect(input: OptimiseInput): {
    pressure: PressureLevel;
    tokens: number;
    budgetRemaining: number;
  } {
    const tokens = estimateContextCost({
      messages: input.params.messages,
      system: input.params.system,
      toolCount: input.toolCount,
    });
    const pressure = classifyPressure(tokens, input.contextWindow, this.thresholds);
    return {
      pressure,
      tokens,
      budgetRemaining: remainingBudget(pressure, tokens, input.contextWindow, this.thresholds),
    };
  }

  /**
   * Run the full optimisation pipeline. Always safe to call — when
   * pressure is `calm` the result is effectively a pass-through with
   * cache directives attached.
   */
  optimise(
    input: OptimiseInput,
    routeDecision?: RoutingDecision | null,
    treasuryHeadroom?: SharedSpendHeadroom | null,
    payloadShrinkSettings?: PayloadShrinkSettings | null,
  ): OptimiseResult {
    return this.optimiseInternal(
      input,
      routeDecision,
      treasuryHeadroom,
      payloadShrinkSettings,
      undefined,
    );
  }

  /**
   * Async counterpart used by hosts that have a reachable small model. The
   * model is called before the synchronous compression pipeline, and a
   * deterministic local pass remains the safe fallback if the model is
   * unavailable or aborts.
   */
  async optimiseAsync(
    input: OptimiseInput,
    routeDecision?: RoutingDecision | null,
    treasuryHeadroom?: SharedSpendHeadroom | null,
    payloadShrinkSettings?: PayloadShrinkSettings | null,
    condenser?: FactPreservingCondenser,
  ): Promise<OptimiseResult> {
    const activeCondenser = condenser ?? this.factPreservingCondenser;
    if (!this.condenseEveryTurn || activeCondenser === undefined) {
      return this.optimise(input, routeDecision, treasuryHeadroom, payloadShrinkSettings);
    }

    const category = routeDecision?.category;
    const keepRecent =
      category === undefined
        ? baselineRecentTurns(input.contextWindow)
        : getRecentTurnsBudget(
            category,
            input.contextWindow,
            payloadShrinkSettings?.taskCondenserOverrides,
          );
    const conversationalMessageCount = input.params.messages.filter(
      (message) => message.role !== 'system',
    ).length;
    if (conversationalMessageCount <= keepRecent + 1) {
      return this.optimise(input, routeDecision, treasuryHeadroom, payloadShrinkSettings);
    }
    const protectedUserMessages = collectProtectedUserMessages(input.params.messages, keepRecent);
    try {
      const summary = await activeCondenser.summarise({
        messages: input.params.messages,
        keepRecent,
        protectedUserMessages,
        maxSummaryChars: 600,
        ...(category === undefined ? {} : { category }),
        signal: input.params.signal,
      });
      const precomputed = condenseWithSummary(input.params.messages, summary.trim(), {
        keepRecent,
        maxSummaryChars: 600,
        ...(category === undefined
          ? {}
          : {
              category,
              contextWindow: input.contextWindow,
              ...(payloadShrinkSettings?.taskCondenserOverrides === undefined
                ? {}
                : { categoryOverrides: payloadShrinkSettings.taskCondenserOverrides }),
            }),
      });
      return this.optimiseInternal(
        input,
        routeDecision,
        treasuryHeadroom,
        payloadShrinkSettings,
        precomputed,
        'model',
      );
    } catch {
      return this.optimiseInternal(
        input,
        routeDecision,
        treasuryHeadroom,
        payloadShrinkSettings,
        undefined,
        'deterministic',
      );
    }
  }

  private optimiseInternal(
    input: OptimiseInput,
    routeDecision: RoutingDecision | null | undefined,
    treasuryHeadroom: SharedSpendHeadroom | null | undefined,
    payloadShrinkSettings: PayloadShrinkSettings | null | undefined,
    precomputedCondensation: ReturnType<typeof condenseWithSummary> | undefined,
    condenserModeOverride?: 'model' | 'deterministic',
  ): OptimiseResult {
    const { contextWindow, toolCount } = input;
    const inspect = this.inspect(input);
    this.calls += 1;

    // ADR-0219 Phase 5.30.3 — pin prefix when tools are present this turn.
    if (input.params.tools !== undefined) {
      const opts = input.params.providerOptions ?? {};
      const mode = typeof opts.mitonMode === 'string' ? opts.mitonMode : 'unknown';
      const persona = typeof opts.mitonPersona === 'string' ? opts.mitonPersona : undefined;
      // Prompt/tool audit (P-09): fingerprint the composer's declared cache
      // prefix when the host supplied one. `params.system` is the whole
      // prompt including the per-turn volatile tail, so hashing it would
      // report churn on every turn and tell us nothing; the stable static
      // context alone is far narrower than what the provider actually caches.
      const cachePrefix =
        typeof opts.mitonPromptCachePrefix === 'string'
          ? opts.mitonPromptCachePrefix
          : (this.stableStaticContext ?? input.params.system ?? '');
      this.pinPrefix({
        systemCore: cachePrefix,
        toolNames: input.params.tools.map((t) => t.name),
        mode,
        persona,
      });
    }

    // ADR-0219: Prepend ONLY the stable static context to the system prompt.
    // Volatile content travels via `providerOptions.mitonVolatileTail` so
    // Anthropic can emit it as a second uncached system block.
    let baseParams: StreamParams = input.params;
    if (this.stableStaticContext !== null) {
      const existingSystem = input.params.system ?? '';
      baseParams = {
        ...input.params,
        system: `${this.stableStaticContext}\n\n---\n\n${existingSystem}`.trim(),
      };
    }

    let workingParams: StreamParams = baseParams;
    let compression: CompressionResult | null = null;
    let removedTokens = 0;
    let condensationRun = false;
    let condensationChanged = false;
    const condenserMode: 'model' | 'deterministic' | 'disabled' = !this.condenseEveryTurn
      ? 'disabled'
      : (condenserModeOverride ?? 'deterministic');

    if (this.condenseEveryTurn) {
      condensationRun = true;
      this.condensationRuns += 1;
      const category = routeDecision?.category;
      const recentTurns =
        category !== undefined
          ? getRecentTurnsBudget(
              category,
              contextWindow,
              payloadShrinkSettings?.taskCondenserOverrides,
            )
          : baselineRecentTurns(contextWindow);
      const turnCondense =
        precomputedCondensation ??
        condense(workingParams.messages, {
          keepRecent: recentTurns,
          ...(category !== undefined
            ? {
                category,
                contextWindow,
                ...(payloadShrinkSettings?.taskCondenserOverrides !== undefined
                  ? { categoryOverrides: payloadShrinkSettings.taskCondenserOverrides }
                  : {}),
              }
            : {}),
        });
      if (turnCondense.summarisedCount > 0) {
        workingParams = { ...workingParams, messages: turnCondense.messages as Message[] };
        condensationChanged = true;
        removedTokens += turnCondense.removedTokens - turnCondense.summaryTokens;
        this.condensedCount += turnCondense.summarisedCount;
        this.totalTokensSaved += Math.max(
          0,
          turnCondense.removedTokens - turnCondense.summaryTokens,
        );
        this.lastChurnReason = 'condense';
      }
    }

    const hasActiveMilestones = (input.activeMilestoneCount ?? 0) > 0;
    const isAggressive =
      (contextWindow < 32000 || treasuryHeadroom?.status === 'critical') && !hasActiveMilestones;
    const isRelaxed = contextWindow >= 200000 || hasActiveMilestones;

    if (inspect.pressure === 'soft' || inspect.pressure === 'hard' || isAggressive) {
      // Phase 5.15 (ADR-0131) — the `dedupeOptions` / `shrinkOptions`
      // passthroughs on the settings object override the simple `aggressive`
      // boolean when callers want explicit thresholds (test fixtures; the
      // desktop settings panel sets `aggressive` and relies on the defaults
      // inside `compress()`).
      const shrinkAggressive = payloadShrinkSettings?.aggressive ?? false;
      const passedDedupeOptions = payloadShrinkSettings?.dedupeOptions;
      const passedShrinkOptions = payloadShrinkSettings?.shrinkOptions;
      const passedOverrides = payloadShrinkSettings?.taskCondenserOverrides;
      // Phase 5.19 (ADR-0134) — record the routing category that won and
      // the per-category recent-turns budget derived for this turn. The
      // counters stay fresh: a calm pass-through below records `null`,
      // the soft / hard / aggressive block below records the category.
      const category = routeDecision?.category ?? null;
      if (category !== null) {
        this.categoryApplied = category;
        this.categoryRecentTurnsBudget = getRecentTurnsBudget(
          category,
          contextWindow,
          passedOverrides,
        );
      }
      const pass = compress({
        messages: workingParams.messages,
        system: workingParams.system,
        keepRecent: 6,
        maxTokens: Math.floor(contextWindow * this.thresholds.softLimit),
        routeDecision,
        treasuryHeadroom,
        // Phase 5.19 (ADR-0134) — forward the routing category + per-category
        // overrides so `compress()` can use the per-category recent-turns
        // budget when the secondary `condense()` pass fires.
        category,
        categoryOverrides: passedOverrides,
        // Prompt/tool audit (P-01) — the span `compress` may never trim away.
        ...(typeof workingParams.providerOptions?.mitonPromptCore === 'string'
          ? { systemCore: workingParams.providerOptions.mitonPromptCore }
          : {}),
        payloadShrink: {
          enabled: payloadShrinkSettings?.enabled ?? true,
          aggressive: shrinkAggressive,
          ...(passedDedupeOptions !== undefined ? { dedupeOptions: passedDedupeOptions } : {}),
          ...(passedShrinkOptions !== undefined ? { shrinkOptions: passedShrinkOptions } : {}),
        },
      });
      if (
        pass.summary.summarisedMessages > 0 ||
        pass.summary.strippedToolResults > 0 ||
        pass.summary.trimmedSystemLines > 0 ||
        pass.summary.deduplicatedToolResults > 0 ||
        pass.summary.shrunkPayloads > 0
      ) {
        compression = pass;
        workingParams = {
          ...workingParams,
          messages: pass.messages as Message[],
          system: pass.system ?? workingParams.system,
        };
        removedTokens += pass.summary.removedTokens;
        this.condensedCount += pass.summary.summarisedMessages;
        this.strippedCount += pass.summary.strippedToolResults;
        this.trimmedSystemCount += pass.summary.trimmedSystemLines;
        this.deduplicatedCount += pass.summary.deduplicatedToolResults;
        this.shrunkPayloadsCount += pass.summary.shrunkPayloads;
        this.removedBytesCount += pass.summary.removedBytes;
        this.totalTokensSaved += Math.max(0, removedTokens);
        // ADR-0219 — material rewrite resets the cached prefix.
        if (pass.summary.summarisedMessages > 0) {
          this.lastChurnReason = 'condense';
        }
      }
    }

    if (inspect.pressure === 'hard' || inspect.pressure === 'critical') {
      // Phase 5.19 (ADR-0134) — pass the routing category + per-category
      // overrides into the secondary `condense()` pass so its recent-turns
      // budget honours the user's per-category table when the soft
      // pre-pass had to bail. `keepRecent` stays explicit (4) so the
      // emergency floor is preserved; `condense()`'s precedence rules
      // ensure the explicit value wins.
      const condensePass = condense(workingParams.messages, {
        keepRecent: 4,
        ...(this.categoryApplied !== null
          ? {
              category: this.categoryApplied,
              contextWindow,
              ...(payloadShrinkSettings?.taskCondenserOverrides !== undefined
                ? {
                    categoryOverrides: payloadShrinkSettings.taskCondenserOverrides,
                  }
                : {}),
            }
          : {}),
      });
      if (condensePass.summarisedCount > 0) {
        workingParams = { ...workingParams, messages: condensePass.messages as Message[] };
        removedTokens += condensePass.removedTokens - condensePass.summaryTokens;
        this.condensedCount += condensePass.summarisedCount;
        this.totalTokensSaved += Math.max(
          0,
          condensePass.removedTokens - condensePass.summaryTokens,
        );
        this.lastChurnReason = 'condense';
      }
      if (
        workingParams.system !== undefined &&
        workingParams.system.length > 2000 &&
        !isAggressive &&
        !isRelaxed
      ) {
        // Prompt/tool audit (P-01): trim around the composer's declared core
        // rather than keeping the first N lines and hoping. `mitonPromptCore`
        // is set by `composeSystemPrompt`; without it this falls back to the
        // old behaviour so non-host callers are unaffected.
        const promptCore =
          typeof workingParams.providerOptions?.mitonPromptCore === 'string'
            ? workingParams.providerOptions.mitonPromptCore
            : '';
        const lineBudgetTokens = estimateTokens(
          workingParams.system.split(/\r?\n/).slice(0, SYSTEM_PROMPT_MAX_LINES).join('\n'),
        ).tokens;
        const trimmed = compressSystemPromptPreservingCore(
          workingParams.system,
          promptCore,
          lineBudgetTokens,
        );
        if (trimmed.removedLines > 0) {
          workingParams = { ...workingParams, system: trimmed.system };
          removedTokens += trimmed.removedTokens;
          this.trimmedSystemCount += trimmed.removedLines;
          this.totalTokensSaved += trimmed.removedTokens;
        }
      }
    }

    const analysis = analyseCacheability({
      systemPrompt: workingParams.system,
      messages: workingParams.messages,
      toolCount,
      supportsCache: routeDecision?.candidate?.profile?.capabilities?.supportsPromptCache ?? false,
    });
    this.cacheHitsEstimate += Math.round(analysis.estimatedHitRatio * input.contextWindow);
    const nativeOpts = readNativeCacheOptions(workingParams);
    let withCache = withCacheDirectives(workingParams, analysis, toolCount, nativeOpts);
    let cachePlan: import('./shared-types').CachePlan | undefined;
    if (input.cacheProfile !== undefined) {
      const planInput: BuildCachePlanInput = {
        profile: input.cacheProfile,
        analysis,
        toolNames: workingParams.tools?.map((tool) => tool.name) ?? [],
        ...(input.toolContractFingerprint === undefined
          ? {}
          : { toolContractFingerprint: input.toolContractFingerprint }),
        ...(input.preferredCacheTtl === undefined ? {} : { preferredTtl: input.preferredCacheTtl }),
        ...(input.namedCacheResource === undefined
          ? {}
          : { namedResourceName: input.namedCacheResource }),
        ...(condensationChanged ? { invalidationBoundary: 'compaction' } : {}),
      };
      cachePlan = buildCachePlan(planInput);
      withCache = applyCachePlan(withCache, cachePlan);
      this.lastCacheProfile = input.cacheProfile;
      this.lastCachePlan = cachePlan;
      this.lastActivityAtMs = Date.now();
    }

    // ADR-0219 — attach volatile tail for Anthropic (second uncached system block).
    if (this.volatileStaticContext !== null && this.volatileStaticContext.length > 0) {
      const prior = withCache.providerOptions ?? {};
      withCache = {
        ...withCache,
        providerOptions: {
          ...prior,
          mitonVolatileTail: this.volatileStaticContext,
        },
      };
    }

    // Phase 5.23 — emit local KV-cache directive via providerOptions when the
    // prober confirmed support. Adapters translate to native keep_alive /
    // cache_prompt / prefix fields.
    if (this.localCacheSupport?.supported) {
      const support = this.localCacheSupport;
      const prior = withCache.providerOptions ?? {};
      if (support.provider === 'ollama') {
        withCache = {
          ...withCache,
          providerOptions: { ...prior, keep_alive: DEFAULT_OLLAMA_KEEP_ALIVE },
        };
      } else if (support.provider === 'llamaCpp') {
        withCache = {
          ...withCache,
          providerOptions: { ...prior, cache_prompt: true },
        };
      } else if (support.provider === 'vllm') {
        withCache = {
          ...withCache,
          providerOptions: { ...prior, prefix: true },
        };
      }
      this.localCacheTurns += 1;
      const systemTokens = estimateContextCost({
        messages: [],
        system: withCache.system,
        toolCount: 0,
      });
      if (this.localCacheTurns === 1) {
        this.localCacheWriteTokens += systemTokens;
      }
    }

    return {
      params: withCache,
      analysis,
      ...(cachePlan === undefined ? {} : { cachePlan }),
      compression,
      pressure: inspect.pressure,
      removedTokens,
      cacheReadSavingsRatio: analysis.estimatedHitRatio,
      condensationRun,
      condensationChanged,
      condenserMode,
    };
  }

  /**
   * Called after a provider response with its token usage. Forge uses
   * `cacheReadTokens` to refine its hit-ratio estimate.
   */
  recordUsage(usage: TokenUsage): void {
    const cacheRead = usage.cacheReadTokens ?? 0;
    const denom = usage.inputTokens + cacheRead;
    this.lastCacheHitRatio = denom > 0 ? cacheRead / denom : 0;

    if (cacheRead > 0) {
      this.cacheHitsEstimate += cacheRead;
      if (this.localCacheSupport?.supported) {
        this.localCacheReadTokens += cacheRead;
      }
    } else if (this.localCacheSupport?.supported && usage.inputTokens > 0) {
      this.localCacheWriteTokens += usage.inputTokens;
    }
  }

  /**
   * Return a roll-up of what Forge has done. Used by Pulse to display
   * a "Forge saved N tokens" badge.
   */
  report(): ForgemindReport {
    const denom = this.localCacheReadTokens + this.localCacheWriteTokens;
    const localCacheHitRate = denom > 0 ? this.localCacheReadTokens / denom : 0;
    const warmup = this.evaluateWarmup();
    return {
      calls: this.calls,
      condensationRuns: this.condensationRuns,
      condensedCount: this.condensedCount,
      strippedCount: this.strippedCount,
      trimmedSystemCount: this.trimmedSystemCount,
      cacheHitsEstimate: this.cacheHitsEstimate,
      totalTokensSaved: this.totalTokensSaved,
      staticContextHash: this.staticContextHash,
      staticContextCacheHits: this.staticContextCacheHits,
      deduplicatedCount: this.deduplicatedCount,
      shrunkPayloadsCount: this.shrunkPayloadsCount,
      removedBytesCount: this.removedBytesCount,
      categoryApplied: this.categoryApplied,
      categoryRecentTurnsBudget: this.categoryRecentTurnsBudget,
      localCacheHitRate,
      localCacheReadTokens: this.localCacheReadTokens,
      localCacheWriteTokens: this.localCacheWriteTokens,
      prefixFingerprint: this.prefixFingerprint,
      lastChurnReason: this.lastChurnReason,
      cacheHitRatio: this.lastCacheHitRatio,
      warmupRecommended: warmup.decision.shouldWarm,
      warmupExpiresInMs: Math.max(0, warmup.decision.nextWarmAtMs - Date.now()),
    };
  }

  /**
   * Evaluate whether the active session's prompt cache is approaching TTL
   * expiry. Display-only: no keepalive request is built or sent. Pulse shows
   * a warm hint from `warmupRecommended`.
   */
  evaluateWarmup(nowMs = Date.now()): {
    readonly decision: CacheWarmupDecision;
  } {
    if (!this.lastCacheProfile || !this.lastCachePlan) {
      return {
        decision: {
          shouldWarm: false,
          ttlWindowMs: 0,
          nextWarmAtMs: nowMs,
          reason: 'unsupported',
        },
      };
    }
    const decision = evaluateCacheWarmup({
      profile: this.lastCacheProfile,
      plan: this.lastCachePlan,
      lastActivityAtMs: this.lastActivityAtMs,
      nowMs,
    });
    return { decision };
  }

  /**
   * Build a child subagent's cache plan by inheriting the parent's cached
   * system/tools prefix when the child runs on the same route (`B7`).
   */
  buildChildCachePlan(child: {
    readonly providerId: string;
    readonly modelId: string;
    readonly childSystemStablePrefix: string;
    readonly parentSystemStablePrefix: string;
    readonly childToolContractFingerprint?: string;
  }): import('./shared-types').CachePlan | undefined {
    if (!this.lastCachePlan) return undefined;
    return inheritSubagentCachePlan(this.lastCachePlan, child);
  }

  /**
   * Reset counters. Useful when the user starts a new session.
   */
  reset(): void {
    this.calls = 0;
    this.condensationRuns = 0;
    this.condensedCount = 0;
    this.strippedCount = 0;
    this.trimmedSystemCount = 0;
    this.cacheHitsEstimate = 0;
    this.totalTokensSaved = 0;
    this.deduplicatedCount = 0;
    this.shrunkPayloadsCount = 0;
    this.removedBytesCount = 0;
    this.categoryApplied = null;
    this.categoryRecentTurnsBudget = null;
    this.localCacheReadTokens = 0;
    this.localCacheWriteTokens = 0;
    this.localCacheTurns = 0;
    // Keep localCacheSupport — it is a provider capability, not session state.
    this.stableStaticContext = null;
    this.volatileStaticContext = null;
    this.staticContextHash = null;
    this.staticContextCacheHits = 0;
    this.prefixFingerprint = null;
    this.lastChurnReason = 'none';
    this.pinnedMode = null;
    this.pinnedPersona = null;
    this.pinnedToolNamesKey = null;
    this.lastCacheHitRatio = 0;
    this.lastCacheProfile = null;
    this.lastCachePlan = null;
    this.lastActivityAtMs = 0;
  }
}

/** Simple djb2 → base36 fingerprint for prefix pin state. */
function djb2Fingerprint(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  }
  return `pf:${(hash >>> 0).toString(36)}`;
}

export function createForgemind(options: ForgemindOptions = {}): Forgemind {
  return new Forgemind(options);
}

function readNativeCacheOptions(params: StreamParams): {
  readonly cacheBreakpointPolicy?: import('./shared-types').CacheBreakpointPolicy;
  readonly cacheTtl?: '5m' | '1h';
} {
  const raw = params.providerOptions?.mitonNative;
  if (raw === undefined || typeof raw !== 'object' || raw === null) return {};
  const rec = raw as Record<string, unknown>;
  const policy = rec['cacheBreakpointPolicy'];
  const ttl = rec['cacheTtl'];
  return {
    ...(typeof policy === 'string'
      ? {
          cacheBreakpointPolicy: policy as import('./shared-types').CacheBreakpointPolicy,
        }
      : {}),
    ...(ttl === '5m' || ttl === '1h' ? { cacheTtl: ttl } : {}),
  };
}

export { estimateTokens, estimateContextCost } from './tokens';
export {
  analyseCacheability,
  buildCacheDirectives,
  withCacheDirectives,
  type CacheAnalysis,
  MIN_CACHEABLE_LENGTH,
} from './caching';
export {
  condense,
  compress,
  compressToolResults,
  compressSystemPrompt,
  baselineRecentTurns,
  getRecentTurnsBudget,
  type CondenseOptions,
  type CondenseResult,
  type CompressionResult,
} from './condenser';
export {
  classifyPressure,
  remainingBudget,
  DEFAULT_THRESHOLDS,
  type PressureLevel,
  type PressureThresholds,
} from './limits';
export {
  DEFAULT_THRESHOLDS as DEFAULT_CONDENSER_CATEGORY_THRESHOLDS,
  resolveCategoryThreshold,
  type CategoryCondenserThreshold,
} from './data/condenser-thresholds';
