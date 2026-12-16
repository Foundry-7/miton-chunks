/**
 * Muses — recordPromptChoice + rankByPastUse.
 *
 * Pure functions for the cross-session memory hook. The host
 * (`apps/desktop/src/stores/musesUsageStore.ts`) persists the
 * `PromptUsageCounter` list to MemoryStore. On Library open, the host
 * passes the counters into `rankByPastUse` and into `listLibrary(..., {
 * rankByUsage })` so the catalogue surfaces what the user actually uses.
 *
 * Per ADR-0049 §OOS-3.
 */

import type { PromptUsageCounter, PromptTemplate } from '../types';

export function recordPromptChoice(
  current: ReadonlyArray<PromptUsageCounter>,
  templateId: string,
  now: number,
): ReadonlyArray<PromptUsageCounter> {
  const next = current.filter((c) => c.templateId !== templateId);
  const existing = current.find((c) => c.templateId === templateId);
  next.unshift({
    templateId,
    count: (existing?.count ?? 0) + 1,
    lastUsedAt: now,
  });
  return next.slice(0, 256);
}

export function rankByPastUse(
  templates: ReadonlyArray<PromptTemplate>,
  counters: ReadonlyArray<PromptUsageCounter>,
): ReadonlyArray<PromptTemplate> {
  if (counters.length === 0) return templates;
  const usageById = new Map(counters.map((c) => [c.templateId, c] as const));
  const scored = templates.map((t) => ({ t, score: usageById.get(t.id)?.count ?? 0 }));
  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.t);
}

export function summariseCounters(counters: ReadonlyArray<PromptUsageCounter>): {
  readonly total: number;
  readonly topN: ReadonlyArray<PromptUsageCounter>;
} {
  const total = counters.reduce((sum, c) => sum + c.count, 0);
  const topN = counters
    .slice()
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  return { total, topN };
}
