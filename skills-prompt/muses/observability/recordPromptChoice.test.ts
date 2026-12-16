import { describe, it, expect } from 'vitest';
import { recordPromptChoice, rankByPastUse, summariseCounters } from './recordPromptChoice';
import { InMemoryTelemetrySink, NullTelemetrySink } from './telemetry';

const NOW = 1_700_000_000_000;

describe('recordPromptChoice', () => {
  it('increments count and updates lastUsedAt', () => {
    const out = recordPromptChoice([], 'muses:docs:readme', NOW);
    expect(out[0]?.templateId).toBe('muses:docs:readme');
    expect(out[0]?.count).toBe(1);
    expect(out[0]?.lastUsedAt).toBe(NOW);
  });

  it('moves the same template to the front on re-use', () => {
    const a = recordPromptChoice([], 'muses:docs:readme', NOW);
    const b = recordPromptChoice(a, 'muses:docs:readme', NOW + 1);
    expect(b.length).toBe(1);
    expect(b[0]?.count).toBe(2);
    expect(b[0]?.lastUsedAt).toBe(NOW + 1);
  });

  it('caps the list at 256 entries', () => {
    let cur: ReturnType<typeof recordPromptChoice> = [];
    for (let i = 0; i < 300; i += 1) {
      cur = recordPromptChoice(cur, `tpl-${i}`, NOW + i);
    }
    expect(cur.length).toBe(256);
  });
});

describe('rankByPastUse', () => {
  it('reorders templates by counter count', () => {
    const ranked = rankByPastUse(
      [
        {
          id: 'a',
          title: 'a',
          description: 'a',
          category: 'code-review',
          variables: [],
          body: '',
          tags: [],
          author: 'miton',
          minAgoraLevel: 'beginner',
          locale: 'en-AU',
          origin: 'builtin',
        },
        {
          id: 'b',
          title: 'b',
          description: 'b',
          category: 'code-review',
          variables: [],
          body: '',
          tags: [],
          author: 'miton',
          minAgoraLevel: 'beginner',
          locale: 'en-AU',
          origin: 'builtin',
        },
      ],
      [{ templateId: 'b', count: 5, lastUsedAt: NOW }],
    );
    expect(ranked[0]?.id).toBe('b');
  });

  it('returns the input unchanged when there are no counters', () => {
    const tpls = [
      {
        id: 'a',
        title: 'a',
        description: 'a',
        category: 'code-review' as const,
        variables: [] as const,
        body: '',
        tags: [] as const,
        author: 'miton',
        minAgoraLevel: 'beginner' as const,
        locale: 'en-AU',
        origin: 'builtin' as const,
      },
    ];
    expect(rankByPastUse(tpls, [])).toBe(tpls);
  });
});

describe('summariseCounters', () => {
  it('sums totals and returns top-5', () => {
    const s = summariseCounters([
      { templateId: 'a', count: 3, lastUsedAt: NOW },
      { templateId: 'b', count: 7, lastUsedAt: NOW },
    ]);
    expect(s.total).toBe(10);
    expect(s.topN[0]?.templateId).toBe('b');
  });
});

describe('telemetry sinks', () => {
  it('NullTelemetrySink is a no-op', () => {
    const s = new NullTelemetrySink();
    s.record({ type: 'library.open', locale: 'en-AU', tab: 'builtin' });
  });

  it('InMemoryTelemetrySink captures and counts events', () => {
    const s = new InMemoryTelemetrySink();
    s.record({ type: 'library.open', locale: 'en-AU', tab: 'builtin' });
    s.record({
      type: 'library.insert',
      templateId: 'x',
      origin: 'builtin',
      category: 'code-review',
    });
    const snap = s.snapshot();
    expect(snap.length).toBe(2);
    expect(s.countByType()['library.open']).toBe(1);
  });
});
