/**
 * Static-context composition for Forge (ADR-0022, amended ADR-0219).
 *
 * Split into a **stable** prefix (session + project — safe to cache) and a
 * **volatile** tail (health, stalls, surface, route — must never precede
 * the cached prefix). Echo memory cards append to the volatile tail and
 * are included in the hash so warm-hit counters stay honest.
 */

export interface StaticContextPayload {
  readonly sessionId: string;
  readonly projectRoot: string;
  readonly activeSurface: string;
  readonly lastRouteDecision?: string;
  readonly healthScore?: number;
  readonly healthTier?: string;
  readonly recentStalls?: ReadonlyArray<{
    readonly timestamp: string;
    readonly provider: string;
    readonly model: string;
  }>;
  /** Optional Echo recall card text (volatile). */
  readonly echoCard?: string;
}

export const SCHEMA_VERSION = 'v2';

export interface ComposedStaticContext {
  readonly stable: string;
  readonly volatile: string;
  /** Full text hash covering stable + volatile (honest warm-hit signal). */
  readonly hashValue: string;
}

/** Stable prefix: session identity only. */
export function composeStableStaticContext(payload: StaticContextPayload): string {
  return [
    `=== STATIC CONTEXT (${SCHEMA_VERSION}, stable, cached across turns) ===`,
    '',
    `Session: ${payload.sessionId}`,
    `Project: ${payload.projectRoot}`,
    '',
    `=== END STABLE CONTEXT ===`,
  ].join('\n');
}

/** Volatile tail: changes freely; never prepended before the cache prefix. */
export function composeVolatileStaticContext(payload: StaticContextPayload): string {
  const healthScore = payload.healthScore !== undefined ? String(payload.healthScore) : 'unknown';
  const healthTier = payload.healthTier ?? 'unknown';
  const lastRouteDecision = payload.lastRouteDecision ?? 'none';
  const recentStalls = payload.recentStalls ?? [];
  const stallLines =
    recentStalls.length > 0
      ? recentStalls.map((s) => `  - ${s.timestamp} | ${s.provider}/${s.model}`).join('\n')
      : '  (none)';

  const lines = [
    `=== SESSION STATUS (${SCHEMA_VERSION}, volatile, not cached) ===`,
    '',
    `Active surface: ${payload.activeSurface}`,
    `Last route: ${lastRouteDecision}`,
    `Health: ${healthScore}/100 (${healthTier})`,
    `Recent stalls (${recentStalls.length}):`,
    stallLines,
  ];

  if (payload.echoCard !== undefined && payload.echoCard.trim() !== '') {
    lines.push('', payload.echoCard.trim());
  }

  lines.push('', `=== END SESSION STATUS ===`);
  return lines.join('\n');
}

/**
 * @deprecated Prefer {@link composeStableStaticContext} +
 * {@link composeVolatileStaticContext}. Kept for callers that still need a
 * single combined block (tests / migration).
 */
export function composeStaticContext(payload: StaticContextPayload): string {
  const stable = composeStableStaticContext(payload);
  const volatile = composeVolatileStaticContext(payload);
  return `${stable}\n\n${volatile}`;
}

function hashText(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    hash = (hash * 31 + c) | 0;
  }
  return `sc:${hash.toString(36)}`;
}

export function hashStaticContext(payload: StaticContextPayload): string {
  return hashText(composeStaticContext(payload));
}

export function composeAndHashStaticContext(payload: StaticContextPayload): ComposedStaticContext {
  const stable = composeStableStaticContext(payload);
  const volatile = composeVolatileStaticContext(payload);
  return {
    stable,
    volatile,
    hashValue: hashText(`${stable}\n\n${volatile}`),
  };
}
