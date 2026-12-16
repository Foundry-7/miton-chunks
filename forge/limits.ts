/**
 * Context-window pressure thresholds for Forge.
 *
 * These constants implement the soft/hard limit model from
 * `docs/pathfinder.md`:
 *
 *   - `softLimit`   — begin optimising. Compression, condensation, and
 *                     cache hinting are all fair game.
 *   - `hardLimit`   — must shrink. Old tool results and stale tool calls
 *                     get dropped; oldest messages get summarised.
 *   - `criticalLimit` — refuse to call the provider. The bridge surfaces
 *                     a context-overflow error and asks the user to
 *                     start a new session.
 *
 * Each is expressed as a fraction of the model's context window so the
 * same Forge can drive Anthropic 200K, OpenAI 128K, and local 32K
 * contexts.
 */

export interface PressureThresholds {
  readonly softLimit: number;
  readonly hardLimit: number;
  readonly criticalLimit: number;
}

export const DEFAULT_THRESHOLDS: PressureThresholds = {
  softLimit: 0.7,
  hardLimit: 0.9,
  criticalLimit: 1.0,
};

export type PressureLevel = 'calm' | 'soft' | 'hard' | 'critical';

/**
 * Classify the current context-window pressure for a given token count
 * and a model capacity.
 */
export function classifyPressure(
  currentTokens: number,
  contextWindow: number,
  thresholds: PressureThresholds = DEFAULT_THRESHOLDS,
): PressureLevel {
  if (contextWindow <= 0) {
    return 'calm';
  }
  const ratio = currentTokens / contextWindow;
  if (ratio >= thresholds.criticalLimit) return 'critical';
  if (ratio >= thresholds.hardLimit) return 'hard';
  if (ratio >= thresholds.softLimit) return 'soft';
  return 'calm';
}

/**
 * Inverse mapping: given a pressure level, what budget (in tokens) of
 * room does the agent have before the next level kicks in?
 */
export function remainingBudget(
  level: PressureLevel,
  currentTokens: number,
  contextWindow: number,
  thresholds: PressureThresholds = DEFAULT_THRESHOLDS,
): number {
  switch (level) {
    case 'critical':
      return 0;
    case 'hard':
      return Math.max(0, Math.floor(contextWindow * thresholds.criticalLimit) - currentTokens);
    case 'soft':
      return Math.max(0, Math.floor(contextWindow * thresholds.hardLimit) - currentTokens);
    case 'calm':
    default:
      return Math.max(0, Math.floor(contextWindow * thresholds.softLimit) - currentTokens);
  }
}
