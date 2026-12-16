import { describe, it, expect } from 'vitest';
import type { LocalModelCandidate, ScoreResult } from './shared-types';
import {
  EMPTY_FILTERS,
  availableLabs,
  filterRecommendations,
  groupRecommendations,
  hasActiveFilters,
  rowStatus,
  sortRecommendations,
  type RecommendationRowData,
} from './recommendationFilters';
import { labForFamily } from './modelLabs';

const labName = (family: string) => labForFamily(family)?.name ?? null;

function row(
  id: string,
  overrides: Partial<LocalModelCandidate> = {},
  result: Partial<ScoreResult> = {},
): RecommendationRowData {
  return {
    model: {
      id,
      family: 'llama',
      sizeGB: 4.8,
      license: 'example/model-65',
      sources: ['ollama'],
      ...overrides,
    },
    result: { score: 0.6, reasons: [], blockers: [], ...result },
  };
}

describe('rowStatus', () => {
  it('is wont-fit only for a genuine zero score', () => {
    expect(rowStatus(row('a', {}, { score: 0 }))).toBe('wont-fit');
  });

  it('is needs-licence for an actionable licence gate, not wont-fit', () => {
    const status = rowStatus(
      row('a', {}, { blockers: [{ kind: 'licence', message: 'Accept', actionable: true }] }),
    );
    // The bug this pins: a licence click-through used to zero the score and read
    // as "this model is wrong for you".
    expect(status).toBe('needs-licence');
  });

  it('is held for a non-actionable gate', () => {
    expect(
      rowStatus(
        row('a', {}, { blockers: [{ kind: 'policy', message: 'Held', actionable: false }] }),
      ),
    ).toBe('held');
  });

  it('is ready with a positive score and no gates', () => {
    expect(rowStatus(row('a'))).toBe('ready');
  });
});

describe('filterRecommendations', () => {
  const rows = [
    row('vision-model', { capabilities: { vision: true, completion: true } }),
    row('tool-model', { capabilities: { tools: true, completion: true } }),
    row('bare-model', { capabilities: { completion: true } }),
    row('unknown-caps'),
  ];

  it('returns everything when no filter is active', () => {
    expect(filterRecommendations(rows, EMPTY_FILTERS, labName)).toHaveLength(4);
  });

  it('keeps only models that reported the capability', () => {
    const visible = filterRecommendations(rows, { ...EMPTY_FILTERS, vision: true }, labName);
    expect(visible.map((r) => r.model.id)).toEqual(['vision-model']);
  });

  it('excludes unknown capabilities rather than assuming them', () => {
    // `unknown-caps` never claimed tools; a filter that matched it would promise
    // a capability the adapter never reported.
    const visible = filterRecommendations(rows, { ...EMPTY_FILTERS, tools: true }, labName);
    expect(visible.map((r) => r.model.id)).toEqual(['tool-model']);
  });

  it('fitsOnly drops zero-score rows but keeps licence-gated ones', () => {
    const mixed = [
      row('fits'),
      row('too-big', {}, { score: 0 }),
      row('gated', {}, { blockers: [{ kind: 'licence', message: 'a', actionable: true }] }),
    ];
    const visible = filterRecommendations(mixed, { ...EMPTY_FILTERS, fitsOnly: true }, labName);
    expect(visible.map((r) => r.model.id)).toEqual(['fits', 'gated']);
  });

  it('readyOnly drops anything with a gate', () => {
    const mixed = [
      row('ready'),
      row('gated', {}, { blockers: [{ kind: 'licence', message: 'a', actionable: true }] }),
    ];
    const visible = filterRecommendations(mixed, { ...EMPTY_FILTERS, readyOnly: true }, labName);
    expect(visible.map((r) => r.model.id)).toEqual(['ready']);
  });

  it('filters by lab and by query', () => {
    const mixed = [row('llama3.1:8b'), row('qwen2.5:7b', { family: 'qwen' })];
    expect(
      filterRecommendations(mixed, { ...EMPTY_FILTERS, lab: 'Alibaba' }, labName).map(
        (r) => r.model.id,
      ),
    ).toEqual(['qwen2.5:7b']);
    expect(
      filterRecommendations(mixed, { ...EMPTY_FILTERS, query: 'LLAMA' }, labName).map(
        (r) => r.model.id,
      ),
    ).toEqual(['llama3.1:8b']);
  });

  it('combines filters conjunctively', () => {
    const mixed = [
      row('a', { capabilities: { vision: true, tools: true, completion: true } }),
      row('b', { capabilities: { vision: true, completion: true } }),
    ];
    const visible = filterRecommendations(
      mixed,
      { ...EMPTY_FILTERS, vision: true, tools: true },
      labName,
    );
    expect(visible.map((r) => r.model.id)).toEqual(['a']);
  });
});

describe('hasActiveFilters', () => {
  it('is false for the empty set and true for each individual filter', () => {
    expect(hasActiveFilters(EMPTY_FILTERS)).toBe(false);
    expect(hasActiveFilters({ ...EMPTY_FILTERS, vision: true })).toBe(true);
    expect(hasActiveFilters({ ...EMPTY_FILTERS, lab: 'Meta' })).toBe(true);
    expect(hasActiveFilters({ ...EMPTY_FILTERS, query: ' x ' })).toBe(true);
    // Whitespace alone is not a filter.
    expect(hasActiveFilters({ ...EMPTY_FILTERS, query: '   ' })).toBe(false);
  });
});

describe('sortRecommendations', () => {
  const rows = [
    row('b-model', { sizeGB: 8 }, { score: 0.5 }),
    row('a-model', { sizeGB: 4 }, { score: 0.9 }),
    row('c-model', { sizeGB: 6 }, { score: 0.5 }),
  ];

  it('sorts by fit descending', () => {
    expect(sortRecommendations(rows, 'fit', 'desc', labName).map((r) => r.model.id)).toEqual([
      'a-model',
      'b-model',
      'c-model',
    ]);
  });

  it('breaks ties by id so renders never reshuffle', () => {
    const tied = sortRecommendations(rows, 'fit', 'desc', labName).slice(1);
    expect(tied.map((r) => r.model.id)).toEqual(['b-model', 'c-model']);
  });

  it('sorts by size and name', () => {
    expect(sortRecommendations(rows, 'size', 'asc', labName)[0]?.model.id).toBe('a-model');
    expect(sortRecommendations(rows, 'name', 'asc', labName)[0]?.model.id).toBe('a-model');
  });

  it('does not mutate the input', () => {
    const original = rows.map((r) => r.model.id);
    sortRecommendations(rows, 'size', 'asc', labName);
    expect(rows.map((r) => r.model.id)).toEqual(original);
  });
});

describe('groupRecommendations', () => {
  it('separates unfit models and orders them by nearest miss', () => {
    const { fitting, wontFit } = groupRecommendations([
      row('fits'),
      row('way-too-big', { sizeGB: 40 }, { score: 0 }),
      row('just-too-big', { sizeGB: 9 }, { score: 0 }),
    ]);
    expect(fitting.map((r) => r.model.id)).toEqual(['fits']);
    // Smallest first — the nearest miss is the one worth freeing memory for.
    expect(wontFit.map((r) => r.model.id)).toEqual(['just-too-big', 'way-too-big']);
  });

  it('keeps licence-gated models in the actionable group', () => {
    const { fitting, wontFit } = groupRecommendations([
      row('gated', {}, { blockers: [{ kind: 'licence', message: 'a', actionable: true }] }),
    ]);
    expect(fitting).toHaveLength(1);
    expect(wontFit).toHaveLength(0);
  });
});

describe('availableLabs', () => {
  it('lists distinct attributed labs, sorted', () => {
    expect(
      availableLabs(
        [row('a'), row('b', { family: 'qwen' }), row('c', { family: 'llama' })],
        labName,
      ),
    ).toEqual(['Alibaba', 'Meta']);
  });

  it('omits unattributed families rather than listing a blank', () => {
    expect(availableLabs([row('x', { family: 'unknown' })], labName)).toEqual([]);
  });
});
