/**
 * Prompt-cache detection and cache-control directives.
 *
 * Anthropic, OpenAI, and Google all support prompt caching. The provider
 * caches a prefix of the conversation and charges a reduced rate to read
 * it back. Forge's job is to:
 *
 *   1. Detect which messages are stable enough to be cached (a long-lived
 *      system prompt, a fixed tool definition block, or a tool result that
 *      will never change).
 *   2. Emit `CacheControlDirective` entries pointing at those message
 *      positions, so the provider adapter can mark the breakpoints.
 *   3. Surface a stable "cache key" so two sessions that share a system
 *      prompt can hit the same cache entry.
 *
 * Providers differ on what they accept (some need `5m`, others `1h`).
 * Forge always emits `5m` and lets the adapter override.
 */

import type {
  CacheControlDirective,
  CacheBreakpointPolicy,
  Message,
  StreamParams,
} from './shared-types';

/**
 * Conservative minimum length (in chars) for a message to be worth caching.
 * Tiny messages are not worth the cache-write cost.
 */
export const MIN_CACHEABLE_LENGTH = 256;

/**
 * Heuristic: a message whose text does not contain a "fresh" marker is
 * considered stable. Fresh markers are signals that the message will
 * change on every turn (e.g. timestamps, random IDs, user-specific values).
 */
const FRESH_MARKERS: readonly RegExp[] = [
  /\$\{[^}]+\}/, // template-literal substitution
  /\{timestamp\}/i,
  /\{user_id\}/i,
  /\{session_id\}/i,
  /\{date\}/i,
  /\{time\}/i,
  /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/, // ISO 8601 timestamp
];

export interface CacheAnalysis {
  /** Positions of messages that are stable enough to cache. */
  readonly cacheablePositions: readonly number[];
  /** Whether the system prompt (-1) should be cached. */
  readonly cacheSystemPrompt: boolean;
  /** Estimated cache-read savings, as a 0-1 ratio of total input. */
  readonly estimatedHitRatio: number;
  /** Stable cache key, derived from the system prompt only. */
  readonly cacheKey: string;
  /** Approximate stable prefix size used for provider minimum-cache gates. */
  readonly estimatedCacheableTokens?: number;
}

/**
 * Decide which messages are cacheable.
 *
 * Rules:
 *   - The system prompt (index -1 in directive terms) is cacheable when
 *     it is long enough and contains no fresh markers.
 *   - Tool definitions are always cacheable (we never mutate them mid-run).
 *   - Assistant messages that contain a tool_use block are *not* cached
 *     because the call id is unique per turn.
 *   - Tool results that were emitted more than 4 turns ago are cacheable
 *     because they have already been read by the model and re-reading
 *     them is unlikely to change the assistant's behaviour.
 */
export function analyseCacheability(input: {
  readonly systemPrompt?: string;
  readonly messages: readonly Message[];
  readonly toolCount: number;
  readonly supportsCache?: boolean;
}): CacheAnalysis {
  const positions: number[] = [];
  let cacheSystem = false;

  if (input.systemPrompt !== undefined) {
    if (input.supportsCache === true && !hasFreshMarker(input.systemPrompt)) {
      cacheSystem = true;
    } else if (
      input.systemPrompt.length >= MIN_CACHEABLE_LENGTH &&
      !hasFreshMarker(input.systemPrompt)
    ) {
      cacheSystem = true;
    }
  }

  for (let i = 0; i < input.messages.length; i += 1) {
    const m = input.messages[i];
    if (m === undefined) continue;
    if (isCacheableMessage(m, i, input.messages.length)) {
      positions.push(i);
    }
  }

  const systemTokens =
    input.systemPrompt !== undefined ? Math.ceil(input.systemPrompt.length / 4) : 0;
  const cachedTokens = systemTokens + input.toolCount * 90 + positions.length * 200;
  const totalTokens = systemTokens + input.messages.length * 400;
  const hitRatio = totalTokens === 0 ? 0 : Math.min(1, cachedTokens / totalTokens);

  return {
    cacheablePositions: positions,
    cacheSystemPrompt: cacheSystem,
    estimatedHitRatio: hitRatio,
    cacheKey: deriveCacheKey(input.systemPrompt),
    estimatedCacheableTokens: cachedTokens,
  };
}

function isCacheableMessage(message: Message, index: number, total: number): boolean {
  if (message.content.length < MIN_CACHEABLE_LENGTH) return false;
  if (hasFreshMarker(message.content)) return false;

  if (message.role === 'assistant') {
    if (message.toolCalls && message.toolCalls.length > 0) return false;
    return true;
  }

  if (message.role === 'tool') {
    return index < total - 4;
  }

  if (message.role === 'user') {
    return index < total - 2;
  }

  return false;
}

function hasFreshMarker(text: string): boolean {
  for (const re of FRESH_MARKERS) {
    if (re.test(text)) return true;
  }
  return false;
}

function deriveCacheKey(systemPrompt: string | undefined): string {
  if (systemPrompt === undefined) return 'miton:no-system';
  let hash = 0;
  for (let i = 0; i < systemPrompt.length; i += 1) {
    const c = systemPrompt.charCodeAt(i);
    hash = (hash * 31 + c) | 0;
  }
  return `miton:sys:${hash.toString(36)}`;
}

/**
 * Translate an analysis into `CacheControlDirective` entries ready to be
 * attached to a `StreamParams`.
 */
export function buildCacheDirectives(
  analysis: CacheAnalysis,
  toolCount = 0,
  options?: {
    readonly cacheBreakpointPolicy?: CacheBreakpointPolicy;
    readonly cacheTtl?: '5m' | '1h';
  },
): CacheControlDirective[] {
  const ttl = options?.cacheTtl ?? '5m';
  const policy = options?.cacheBreakpointPolicy ?? 'system_and_tools';
  const out: CacheControlDirective[] = [];
  if (analysis.cacheSystemPrompt) {
    out.push({ messageIndex: -1, scope: 'default', ttl });
  }
  // Prompt/tool audit (P-10): the tool block is cacheable on its own terms.
  // This used to also require `analysis.cacheSystemPrompt`, which inverted the
  // dependency — tools precede system in the request, they are the most stable
  // part of the payload, and they are 6-10k tokens. A single ISO timestamp
  // anywhere in the prompt tripped `FRESH_MARKERS`, and the tool schemas lost
  // their breakpoint along with it for no reason.
  const includeTools =
    toolCount > 0 && (policy === 'system_and_tools' || policy === 'system_tools_last_stable_turn');
  if (includeTools) {
    out.push({ messageIndex: 0, scope: 'tools', ttl });
  }
  if (policy === 'system_tools_last_stable_turn') {
    for (const pos of analysis.cacheablePositions) {
      out.push({ messageIndex: pos, scope: 'default', ttl });
    }
  } else if (policy === 'system_only') {
    // system only — skip message breakpoints
  } else {
    for (const pos of analysis.cacheablePositions) {
      out.push({ messageIndex: pos, scope: 'default', ttl });
    }
  }
  return out;
}

/**
 * Convenience: analyse and attach cache directives to a `StreamParams`.
 * Returns a new object; never mutates the input.
 */
export function withCacheDirectives(
  params: StreamParams,
  analysis: CacheAnalysis,
  toolCount = 0,
  options?: {
    readonly cacheBreakpointPolicy?: CacheBreakpointPolicy;
    readonly cacheTtl?: '5m' | '1h';
  },
): StreamParams {
  const directives = buildCacheDirectives(analysis, toolCount, options);
  if (directives.length === 0) return params;
  return { ...params, cacheControl: directives };
}
