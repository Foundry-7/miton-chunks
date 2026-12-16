/**
 * Phase 5.19 — Task-Aware Condenser Thresholds (ADR-0134)
 *
 * Per-category recent-turns presets that compose with the context-window-keyed
 * baseline in `getRecentTurnsBudget()` (`packages/forge/src/condenser.ts`).
 *
 * The context window still matters: an 8k model cannot preserve 32 recent
 * turns, a 200k model easily can. The per-category table layers on top of
 * the window baseline — multipliers widen or narrow the recent-turns count,
 * while absolute floor / ceiling clip runaway results (a 0.5× multiplier on
 * an 8k model must still preserve at least 4 turns, the existing floor).
 *
 * Defaults preserve current behaviour for `planning` and `code_generation`
 * (1.0 / 1.0) and widen other categories' recent-turns bounds. Users with a
 * sensitive eye for `simple_chat` can override per category from
 * Settings → Advanced → Task condenser.
 *
 * The category union is the routing category Pathfinder emits on every
 * `routingDecision.category` (`packages/shared/src/sessions.ts`).
 */

import type { TaskCategory } from '../shared-types';

/**
 * One row of the per-category table. Multipliers compose with the
 * context-window-keyed baseline; the floor / ceiling are absolute (in
 * recent turns) and clip the multiplier output.
 */
export interface CategoryCondenserThreshold {
  /**
   * Multiplier applied to the context-window-keyed `keepRecent` baseline.
   * `1.0` preserves the baseline; `0.5` halves the count; `1.5` widens it.
   */
  readonly keepRecentMultiplier: number;
  /**
   * Optional absolute floor (in recent turns) regardless of multiplier.
   * Prevents runaway narrowing — e.g. a 0.5× multiplier on an 8k model
   * still preserves at least 4 turns.
   */
  readonly keepRecentFloor?: number;
  /**
   * Optional absolute ceiling (in recent turns) regardless of multiplier.
   * Prevents runaway widening — e.g. the ceiling for `code_generation`
   * is 32 turns even at 200k context windows.
   */
  readonly keepRecentCeiling?: number;
  /**
   * Multiplier applied to the summary-budget baseline. Reserved for the
   * follow-up Summary-budget seam in `compress()`; today the
   * `maxSummaryChars` knob in `CondenseOptions` is the equivalent.
   */
  readonly summaryBudgetMultiplier: number;
}

/**
 * Default per-category thresholds. See ADR-0134 §"5.19.1" for the rationale
 * on each row — the heuristics are documented, not measured; the eval harness
 * (ADR-0132 / Phase 5.17) replays them on every change.
 */
export const DEFAULT_THRESHOLDS: Readonly<Record<TaskCategory, CategoryCondenserThreshold>> = {
  simple_chat: {
    keepRecentMultiplier: 0.5,
    summaryBudgetMultiplier: 0.75,
  },
  code_generation: {
    keepRecentMultiplier: 1.0,
    keepRecentCeiling: 32,
    summaryBudgetMultiplier: 1.0,
  },
  code_review: {
    keepRecentMultiplier: 1.2,
    keepRecentCeiling: 24,
    summaryBudgetMultiplier: 1.1,
  },
  debugging: {
    keepRecentMultiplier: 1.5,
    keepRecentCeiling: 40,
    summaryBudgetMultiplier: 1.2,
  },
  planning: {
    keepRecentMultiplier: 1.0,
    summaryBudgetMultiplier: 1.0,
  },
  data_analysis: {
    keepRecentMultiplier: 1.2,
    keepRecentCeiling: 28,
    summaryBudgetMultiplier: 1.1,
  },
  creative_writing: {
    keepRecentMultiplier: 0.75,
    summaryBudgetMultiplier: 0.9,
  },
  research: {
    keepRecentMultiplier: 1.3,
    keepRecentCeiling: 32,
    summaryBudgetMultiplier: 1.15,
  },
  architecture_decision: {
    keepRecentMultiplier: 1.4,
    keepRecentCeiling: 36,
    summaryBudgetMultiplier: 1.2,
  },
  // Phase 20.4.1 (ADR-0197): inline-completion requests never enter a chat
  // turn or `compress()` — this row exists only to satisfy the exhaustive
  // `Record<TaskCategory, ...>` and is unreachable in practice.
  inline_completion: {
    keepRecentMultiplier: 1.0,
    summaryBudgetMultiplier: 1.0,
  },
};

/**
 * Look up a threshold row, honouring per-category overrides when supplied.
 * The overrides shape matches the per-category table (same multiplier +
 * floor / ceiling + summary-budget multiplier fields). An undefined entry in
 * `overrides` falls back to `DEFAULT_THRESHOLDS`.
 */
export function resolveCategoryThreshold(
  category: TaskCategory,
  overrides?: Readonly<Partial<Record<TaskCategory, CategoryCondenserThreshold>>>,
): CategoryCondenserThreshold {
  const override = overrides?.[category];
  return override ?? DEFAULT_THRESHOLDS[category];
}
