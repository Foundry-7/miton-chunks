/**
 * Muses — community feed reader.
 *
 * Wraps the bundled `data/community/feed.json` in a read-only interface
 * that returns typed `CommunityPromptEntry` records. The host app loads
 * the JSON file via Vite's `import` and passes the result here.
 *
 * Per ADR-0049: v1-lite — single feed, no install lifecycle. The feed is
 * shipped inside the bundle and refreshed on app update. A future v1.1
 * can swap this for a network fetch.
 */

import type { CommunityFeed, CommunityPromptEntry } from '../types';
import { parseCommunityEntry, CommunityEntryParseError } from './parseCommunityEntry';

export interface ListCommunityFeedOptions {
  readonly category?: CommunityPromptEntry['category'];
  readonly search?: string;
  readonly locale?: string;
  readonly limit?: number;
  readonly offset?: number;
}

export interface ListCommunityFeedResult {
  readonly entries: ReadonlyArray<CommunityPromptEntry>;
  readonly total: number;
  readonly skipped: ReadonlyArray<{ readonly entryId: string; readonly reason: string }>;
}

export function listCommunityFeed(
  feed: CommunityFeed,
  options: ListCommunityFeedOptions = {},
): ListCommunityFeedResult {
  const skipped: Array<{ entryId: string; reason: string }> = [];
  const valid: CommunityPromptEntry[] = [];
  feed.entries.forEach((entry, index) => {
    try {
      const parsed = parseCommunityEntry(entry, index);
      valid.push(parsed);
    } catch (err: unknown) {
      if (err instanceof CommunityEntryParseError) {
        skipped.push({ entryId: err.entryId, reason: err.message });
      } else {
        skipped.push({ entryId: `#${index}`, reason: 'unknown parse error' });
      }
    }
  });
  const locale = options.locale;
  const filtered = valid.filter((e) => {
    if (options.category && e.category !== options.category) return false;
    if (locale && e.locale !== locale) return false;
    if (options.search) {
      const needle = options.search.toLowerCase();
      const inTitle = e.title.toLowerCase().includes(needle);
      const inDesc = e.description.toLowerCase().includes(needle);
      const inTag = e.tags.some((t) => t.toLowerCase().includes(needle));
      if (!inTitle && !inDesc && !inTag) return false;
    }
    return true;
  });
  const offset = options.offset ?? 0;
  const limit = options.limit ?? 200;
  return {
    entries: filtered.slice(offset, offset + limit),
    total: filtered.length,
    skipped,
  };
}

export function searchCommunityFeed(
  feed: CommunityFeed,
  query: string,
  options: ListCommunityFeedOptions = {},
): ListCommunityFeedResult {
  return listCommunityFeed(feed, { ...options, search: query });
}
