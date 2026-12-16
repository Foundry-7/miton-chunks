import type {
  RoutingDecision,
  TaskCategory,
  RestrictionSet,
  ModelProfile,
  RoutingCapabilityDemand,
} from './shared-types';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Key that uniquely identifies a cached routing decision. */
export interface RouteCacheKey {
  /** Task category as classified by the classifier. */
  category: TaskCategory;
  /** Numeric routing profile position (0-4). */
  profile: number;
  /** Hash of the restrictions object for the current turn. */
  restrictionsHash: string;
  /** Hash of the candidate set (model IDs sorted, joined). */
  candidateSetHash: string;
  /** Session ID, so cache entries are isolated per-session. */
  sessionId: string;
  /** Prompt-derived capability fingerprint; same category can have different demand. */
  capabilityDemandHash?: string;
}

/** A cached routing decision. */
export interface RouteCacheEntry {
  key: RouteCacheKey;
  decision: RoutingDecision;
  /** Timestamp (ms) of when this entry was inserted. */
  createdAt: number;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Sliding TTL — entries expire after 30 seconds. */
const TTL_MS = 30_000;

/** Maximum cache size (LRU eviction). */
const MAX_SIZE = 64;

// ---------------------------------------------------------------------------
// Fast hash (djb2a)
// ---------------------------------------------------------------------------

function djb2a(input: string): number {
  let hash = 5381;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) + hash) ^ input.charCodeAt(i);
  }
  return hash >>> 0;
}

// ---------------------------------------------------------------------------
// Key builders
// ---------------------------------------------------------------------------

function restrictionsHash(r: RestrictionSet): string {
  const parts: string[] = [];
  if (r.localOnly) parts.push('localOnly');
  if (r.freeOnly) parts.push('freeOnly');
  if (r.airgapped) parts.push('airgapped');
  if (r.mustSupportTools) parts.push('mustSupportTools');
  if (r.mustSupportImages) parts.push('mustSupportImages');
  if (r.mustSupportThinking) parts.push('mustSupportThinking');
  if (r.maxCostPerMillionTokens !== undefined) parts.push(`maxCost:${r.maxCostPerMillionTokens}`);
  if (r.excludeModels?.length) parts.push(`exclude:${[...r.excludeModels].sort().join(',')}`);
  if (r.includeModels?.length) parts.push(`include:${[...r.includeModels].sort().join(',')}`);
  if (r.preferredProviders?.length)
    parts.push(`prefer:${[...r.preferredProviders].sort().join(',')}`);
  return djb2a(parts.join('|')).toString(16);
}

function candidateSetHash(candidates: ModelProfile[]): string {
  const ids = candidates
    .map((c) => {
      const snapshot = c.scoreSnapshot;
      return [
        `${c.provider}:${c.model}`,
        c.qualityScores.code.toFixed(3),
        c.qualityScores.reasoning.toFixed(3),
        c.qualityScores.speed.toFixed(3),
        c.qualityScores.instructionFollowing.toFixed(3),
        c.cost.costPerMillionInput.toFixed(6),
        c.cost.costPerMillionOutput.toFixed(6),
        c.pricingKnown === true ? 'priced' : 'unpriced',
        snapshot?.lastUpdated ?? '',
      ].join(':');
    })
    .sort()
    .join(',');
  return djb2a(ids).toString(16);
}

function capabilityDemandHash(demand?: RoutingCapabilityDemand): string {
  if (demand === undefined) return '';
  const value = [
    demand.complexity,
    demand.preferred.join(','),
    demand.required.join(','),
    demand.signals.join(','),
  ].join('|');
  return djb2a(value).toString(16);
}

function serialiseKey(key: RouteCacheKey): string {
  return `${key.sessionId}|${key.category}|${key.profile}|${key.restrictionsHash}|${key.candidateSetHash}|${key.capabilityDemandHash ?? ''}`;
}

// ---------------------------------------------------------------------------
// RouteCache
// ---------------------------------------------------------------------------

/**
 * A sliding-TTL LRU cache for routing decisions.
 *
 * - Entries expire after 30 seconds (sliding TTL — access resets the timer).
 * - Maximum 64 entries; least-recently-used is evicted on overflow.
 * - Invalidated by caller on health-change, profile-change, or provider-change events.
 */
export class RouteCache {
  private store = new Map<string, RouteCacheEntry>();
  private accessOrder: string[] = [];

  // ── Public API ──────────────────────────────────────────────────────────

  /**
   * Build a cache key from the current routing context.
   */
  static buildKey(params: {
    category: TaskCategory;
    profile: number;
    restrictions: RestrictionSet;
    candidates: ModelProfile[];
    sessionId: string;
    capabilityDemand?: RoutingCapabilityDemand;
  }): RouteCacheKey {
    return {
      category: params.category,
      profile: params.profile,
      restrictionsHash: restrictionsHash(params.restrictions),
      candidateSetHash: candidateSetHash(params.candidates),
      sessionId: params.sessionId,
      capabilityDemandHash: capabilityDemandHash(params.capabilityDemand),
    };
  }

  /**
   * Look up a cached decision. Returns `null` on miss or expiry.
   * Access resets the TTL (sliding window).
   */
  get(key: RouteCacheKey): RoutingDecision | null {
    const raw = this.store.get(serialiseKey(key));
    if (!raw) return null;

    const age = Date.now() - raw.createdAt;
    if (age >= TTL_MS) {
      this.store.delete(serialiseKey(key));
      this.removeFromOrder(serialiseKey(key));
      return null;
    }

    // Sliding TTL: reset the timer.
    raw.createdAt = Date.now();
    this.touch(serialiseKey(key));
    return raw.decision;
  }

  /**
   * Store a routing decision.
   * Evicts the LRU entry if the cache is full.
   */
  set(key: RouteCacheKey, decision: RoutingDecision): void {
    const serialised = serialiseKey(key);

    // Evict LRU if full.
    if (this.store.size >= MAX_SIZE && !this.store.has(serialised)) {
      const lru = this.accessOrder[0];
      if (lru) {
        this.store.delete(lru);
        this.accessOrder.shift();
      }
    }

    this.store.set(serialised, {
      key,
      decision,
      createdAt: Date.now(),
    });

    this.touch(serialised);
  }

  /** Clear all entries. */
  clear(): void {
    this.store.clear();
    this.accessOrder = [];
  }

  /** Number of entries currently in the cache. */
  get size(): number {
    return this.store.size;
  }

  /**
   * Invalidate entries matching a predicate.
   * Used when the caller detects a health, profile, or provider change.
   */
  invalidate(predicate: (entry: RouteCacheEntry) => boolean): number {
    let count = 0;
    for (const [key, entry] of this.store) {
      if (predicate(entry)) {
        this.store.delete(key);
        this.removeFromOrder(key);
        count++;
      }
    }
    return count;
  }

  // ── Internal helpers ────────────────────────────────────────────────────

  private touch(key: string): void {
    this.removeFromOrder(key);
    this.accessOrder.push(key);
  }

  private removeFromOrder(key: string): void {
    const idx = this.accessOrder.indexOf(key);
    if (idx !== -1) {
      this.accessOrder.splice(idx, 1);
    }
  }
}
