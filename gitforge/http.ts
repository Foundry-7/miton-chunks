/** Shared HTTP helpers for forge adapters. */

export interface ForgeHttpResponse {
  readonly status: number;
  readonly body: unknown;
  /**
   * ADR-0323 — response headers, in the same `[(name, value)]` shape the
   * GitHub seam has always returned. The forge proxies forward an allowlist
   * (the hosts' own paging cursors); GitHub forwards its set as-is. Keys are
   * lower-case.
   */
  readonly headers?: ReadonlyArray<[string, string]>;
}

/** ADR-0323 — the page size one listing request asks for. */
export const FORGE_PAGE_SIZE = 100;

/**
 * ADR-0323 — the follower's loop guard: a listing stops after this many
 * pages even when the host still names a next one. It bounds a misbehaving
 * cursor, not a product limit — the rows returned are the host's own order.
 */
export const FORGE_PAGE_CEILING = 25;

/** One request's query, as the adapters already build it. */
export type PageQuery = ReadonlyArray<[string, string]>;

/**
 * ADR-0323 — one next-page cursor as a query patch on the request already
 * made. A cursor is a *value* the host named (`page`, `start`) — never the
 * destination URL it arrived in — so a hostile `Link` or `next` field cannot
 * steer a credential at another path.
 */
export type PageCursor = ReadonlyArray<[string, string]>;

/** The page size to ask for: the caller's own limit when smaller. */
export function pageSize(limit?: number): string {
  return String(limit === undefined ? FORGE_PAGE_SIZE : Math.min(limit, FORGE_PAGE_SIZE));
}

/** Case-insensitive response header lookup. */
export function headerValue(
  headers: ReadonlyArray<[string, string]> | undefined,
  name: string,
): string | null {
  if (headers === undefined) return null;
  for (const [key, value] of headers) {
    if (key.toLowerCase() === name.toLowerCase()) return value;
  }
  return null;
}

/** A page parameter the host named: digits only, or the cursor is refused. */
function pageParam(value: string | null): PageCursor | null {
  return value !== null && /^[0-9]+$/.test(value) ? [['page', value]] : null;
}

/**
 * ADR-0323 — GitHub's `Link` header cursor: the `rel="next"` entry's `page`
 * parameter. Only the parameter travels; the URL is never fetched.
 */
export function pageCursorFromLinkHeader(resp: ForgeHttpResponse): PageCursor | null {
  const link = headerValue(resp.headers, 'link');
  if (link === null) return null;
  for (const entry of link.split(',')) {
    const match = entry.match(/^\s*<([^>]+)>\s*;\s*rel="?next"?\s*$/);
    if (match?.[1] === undefined) continue;
    try {
      return pageParam(new URL(match[1]).searchParams.get('page'));
    } catch {
      return null;
    }
  }
  return null;
}

/** ADR-0323 — GitLab's `X-Next-Page` cursor. */
export function pageCursorFromHeader(resp: ForgeHttpResponse, name: string): PageCursor | null {
  return pageParam(headerValue(resp.headers, name));
}

/**
 * ADR-0323 — a cursor the host put in the body as a next-page URL (Bitbucket
 * Cloud's `next`). Only the named parameter travels; the URL is never
 * fetched.
 */
export function pageCursorFromUrl(value: unknown, param = 'page'): PageCursor | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    const next = new URL(value).searchParams.get(param);
    return next !== null && /^[0-9]+$/.test(next) ? [[param, next]] : null;
  } catch {
    return null;
  }
}

/** Apply a cursor to the query already sent: replace its keys, keep the rest. */
export function mergeQuery(query: PageQuery, cursor: PageCursor): PageQuery {
  const keys = new Set(cursor.map(([key]) => key));
  return [...query.filter(([key]) => !keys.has(key)), ...cursor];
}

/**
 * ADR-0323 — follow one listing to its end: fetch the first page, take its
 * items, apply the host's own next-page cursor and repeat until the host
 * names no next page, the caller's `limit` is met, or the loop guard stops a
 * misbehaving cursor. The caller's fetch closes over its own `assertOk`
 * action; `itemsOf` picks the page's rows out of whatever shape the host
 * wraps them in.
 */
export async function collectPages<T>(
  fetchPage: (query: PageQuery) => Promise<ForgeHttpResponse>,
  firstQuery: PageQuery,
  cursorOf: (resp: ForgeHttpResponse) => PageCursor | null,
  itemsOf: (resp: ForgeHttpResponse) => ReadonlyArray<T>,
  limit?: number,
): Promise<ReadonlyArray<T>> {
  const items: T[] = [];
  let query: PageQuery = firstQuery;
  for (let page = 0; page < FORGE_PAGE_CEILING; page += 1) {
    const resp = await fetchPage(query);
    for (const item of itemsOf(resp)) items.push(item);
    if (limit !== undefined && items.length >= limit) return items.slice(0, limit);
    const cursor = cursorOf(resp);
    if (cursor === null) return items;
    query = mergeQuery(query, cursor);
  }
  return items;
}

export function asRecord(value: unknown): Record<string, unknown> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

export function asArray(value: unknown): ReadonlyArray<Record<string, unknown>> {
  if (Array.isArray(value)) return value as ReadonlyArray<Record<string, unknown>>;
  return [];
}

export function extractErrorMessage(body: unknown): string {
  const record = asRecord(body);
  if (typeof record.message === 'string' && record.message.length > 0) return record.message;
  if (typeof record.error === 'string' && record.error.length > 0) return record.error;
  if (typeof record.error_description === 'string' && record.error_description.length > 0) {
    return record.error_description;
  }
  if (Array.isArray(record.error_messages) && record.error_messages.length > 0) {
    return record.error_messages.map(String).join('; ');
  }
  if (typeof body === 'string' && body.length > 0) return body.slice(0, 200);
  return 'Request failed';
}

/** Throw when the forge API returned a non-2xx status so callers do not treat errors as empty lists. */
export function assertOk(resp: ForgeHttpResponse, action: string): void {
  if (resp.status >= 200 && resp.status < 300) return;
  throw new Error(`${action} failed (${resp.status}): ${extractErrorMessage(resp.body)}`);
}
