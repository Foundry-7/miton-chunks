import { describe, it, expect } from 'vitest';
import { listCommunityFeed, searchCommunityFeed } from './communityFeed';
import { BUILTIN_COMMUNITY_FEED } from './communityFeedData';
import { CommunityEntryParseError, parseCommunityEntry } from './parseCommunityEntry';

describe('community feed', () => {
  it('lists bundled community entries', () => {
    const r = listCommunityFeed(BUILTIN_COMMUNITY_FEED);
    expect(r.total).toBe(12);
    expect(r.skipped).toEqual([]);
  });

  it('searches by title and tag', () => {
    const r = searchCommunityFeed(BUILTIN_COMMUNITY_FEED, 'heisenbug');
    expect(r.entries.some((e) => e.id === 'community:debug:heisenbug')).toBe(true);
  });

  it('filters by category', () => {
    const r = listCommunityFeed(BUILTIN_COMMUNITY_FEED, { category: 'refactor' });
    expect(r.entries.length).toBeGreaterThan(0);
    for (const e of r.entries) expect(e.category).toBe('refactor');
  });

  it('skips malformed entries with a clear reason', () => {
    const malformed = {
      ...BUILTIN_COMMUNITY_FEED,
      entries: [
        ...BUILTIN_COMMUNITY_FEED.entries,
        {
          id: '',
          title: '',
          description: '',
          category: 'code-review' as const,
          author: 'x',
          version: 'x',
          locale: 'en-AU',
          variables: [] as const,
          body: 'x',
          tags: [] as const,
          checksum: 'x',
        },
      ],
    };
    const r = listCommunityFeed(malformed);
    expect(r.total).toBe(12);
    expect(r.skipped.length).toBe(1);
    expect(r.skipped[0]?.reason).toContain('missing or empty field');
  });
});

describe('parseCommunityEntry', () => {
  it('parses a valid entry', () => {
    const e = parseCommunityEntry(BUILTIN_COMMUNITY_FEED.entries[0], 0);
    expect(e.id).toBe(BUILTIN_COMMUNITY_FEED.entries[0]?.id);
  });

  it('throws CommunityEntryParseError on bad shape', () => {
    expect(() => parseCommunityEntry(null, 0)).toThrow(CommunityEntryParseError);
    expect(() => parseCommunityEntry({ id: 'x' }, 0)).toThrow(CommunityEntryParseError);
  });
});
