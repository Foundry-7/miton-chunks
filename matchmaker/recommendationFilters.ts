/**
 * Filtering, grouping and sorting for the Matchmaker recommendations surface
 * (ADR-0162 §5.28.5).
 *
 * Pure: no store reads, no clock, no IO — the table and the card list both feed
 * their already-scored rows through here, so the two views can never disagree
 * about what is shown or in what order.
 *
 * The grouping exists because a bare "fit 0%" is not information. A model that
 * cannot fit in memory is a different kind of answer from one that fits but
 * ranks low, and an unaccepted licence is not a fitness verdict at all — it is a
 * click. Those three become: ranked rows, a collapsed "won't fit" group, and a
 * per-row status.
 */

import type { LocalModelCandidate, ScoreResult } from './shared-types';

/** One scored candidate as the surface consumes it. */
export interface RecommendationRowData {
  readonly model: LocalModelCandidate;
  readonly result: ScoreResult;
  /** Measured when available, otherwise a clearly labelled host estimate. */
  readonly tokensPerSecond?: number;
  readonly speedSource?: 'measured' | 'estimated';
}

/** What a row needs before it can be installed, in one word for the UI. */
export type RowStatus = 'ready' | 'needs-licence' | 'held' | 'wont-fit';

/**
 * Capability filters. Each is tri-state at the data level but binary here: an
 * active filter keeps only rows that *reported* the capability, never rows where
 * it is merely unknown — a filter that matched unknowns would quietly promise
 * vision on models that never claimed it.
 */
export interface RecommendationFilters {
  readonly vision: boolean;
  readonly tools: boolean;
  readonly reasoning: boolean;
  /** Hide anything that cannot run in the current memory budget. */
  readonly fitsOnly: boolean;
  /** Hide anything still behind a licence gate. */
  readonly readyOnly: boolean;
  /** Lab display name, or `null` for all labs. */
  readonly lab: string | null;
  /** Free-text match against the model id. */
  readonly query: string;
}

export const EMPTY_FILTERS: RecommendationFilters = {
  vision: false,
  tools: false,
  reasoning: false,
  fitsOnly: false,
  readyOnly: false,
  lab: null,
  query: '',
};

/** True when any filter would narrow the list. */
export function hasActiveFilters(filters: RecommendationFilters): boolean {
  return (
    filters.vision ||
    filters.tools ||
    filters.reasoning ||
    filters.fitsOnly ||
    filters.readyOnly ||
    filters.lab !== null ||
    filters.query.trim().length > 0
  );
}

/**
 * Classify a row.
 *
 * `wont-fit` is reserved for a genuine score of 0 — the model cannot do the
 * work. Licence and policy gates never produce it, which is the whole point of
 * separating fit from blockers.
 */
export function rowStatus(row: RecommendationRowData): RowStatus {
  if (row.result.score <= 0) return 'wont-fit';
  if (row.result.blockers.some((b) => b.kind === 'licence' && b.actionable)) return 'needs-licence';
  if (row.result.blockers.length > 0) return 'held';
  return 'ready';
}

/** Apply the filter set. Order is preserved; filtering never re-sorts. */
export function filterRecommendations(
  rows: readonly RecommendationRowData[],
  filters: RecommendationFilters,
  labName: (family: string) => string | null,
): RecommendationRowData[] {
  const query = filters.query.trim().toLowerCase();
  return rows.filter((row) => {
    const caps = row.model.capabilities;
    if (filters.vision && caps?.vision !== true) return false;
    if (filters.tools && caps?.tools !== true) return false;
    if (filters.reasoning && caps?.reasoning !== true) return false;

    const status = rowStatus(row);
    if (filters.fitsOnly && status === 'wont-fit') return false;
    if (filters.readyOnly && status !== 'ready') return false;

    if (filters.lab !== null && labName(row.model.family) !== filters.lab) return false;
    if (query.length > 0 && !row.model.id.toLowerCase().includes(query)) return false;
    return true;
  });
}

export type SortKey = 'fit' | 'name' | 'size' | 'speed' | 'lab';

/**
 * Sort rows. Always deterministic: every comparator falls back to the model id
 * so a re-render can never reshuffle equal rows.
 */
export function sortRecommendations(
  rows: readonly RecommendationRowData[],
  key: SortKey,
  direction: 'asc' | 'desc',
  labName: (family: string) => string | null,
): RecommendationRowData[] {
  const sign = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    let delta = 0;
    switch (key) {
      case 'fit':
        delta = a.result.score - b.result.score;
        break;
      case 'size':
        delta = a.model.sizeGB - b.model.sizeGB;
        break;
      case 'speed':
        delta = (a.tokensPerSecond ?? -1) - (b.tokensPerSecond ?? -1);
        break;
      case 'lab':
        delta = (labName(a.model.family) ?? 'zzz').localeCompare(labName(b.model.family) ?? 'zzz');
        break;
      case 'name':
        delta = a.model.id.localeCompare(b.model.id);
        break;
    }
    if (delta !== 0) return delta * sign;
    return a.model.id.localeCompare(b.model.id);
  });
}

/**
 * Split into what the user can act on and what cannot run here.
 *
 * `fitting` keeps its incoming order (already fit-sorted); `wontFit` is sorted
 * by how close it came, so the nearest miss is first — that is the model worth
 * freeing memory for.
 */
export function groupRecommendations(rows: readonly RecommendationRowData[]): {
  fitting: RecommendationRowData[];
  wontFit: RecommendationRowData[];
} {
  const fitting: RecommendationRowData[] = [];
  const wontFit: RecommendationRowData[] = [];
  for (const row of rows) {
    if (rowStatus(row) === 'wont-fit') wontFit.push(row);
    else fitting.push(row);
  }
  wontFit.sort((a, b) => a.model.sizeGB - b.model.sizeGB || a.model.id.localeCompare(b.model.id));
  return { fitting, wontFit };
}

/** Labs present in the row set, for the filter dropdown. Sorted, deduped. */
export function availableLabs(
  rows: readonly RecommendationRowData[],
  labName: (family: string) => string | null,
): string[] {
  const labs = new Set<string>();
  for (const row of rows) {
    const name = labName(row.model.family);
    if (name !== null) labs.add(name);
  }
  return [...labs].sort((a, b) => a.localeCompare(b));
}
