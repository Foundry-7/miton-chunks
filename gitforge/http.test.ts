import { describe, it, expect } from 'vitest';
import {
  assertOk,
  asArray,
  asRecord,
  collectPages,
  extractErrorMessage,
  FORGE_PAGE_CEILING,
  type ForgeHttpResponse,
  mergeQuery,
  pageCursorFromHeader,
  pageCursorFromLinkHeader,
  pageCursorFromUrl,
  pageSize,
} from './http';

describe('assertOk', () => {
  it('allows 2xx responses', () => {
    expect(() => assertOk({ status: 200, body: [] }, 'list')).not.toThrow();
    expect(() => assertOk({ status: 201, body: {} }, 'create')).not.toThrow();
  });

  it('throws with status and message for auth failures', () => {
    expect(() =>
      assertOk({ status: 401, body: { message: 'Bad credentials' } }, 'listPullRequests'),
    ).toThrow(/listPullRequests failed \(401\): Bad credentials/);
  });

  it('throws a generic message when the body has no message field', () => {
    expect(() => assertOk({ status: 500, body: null }, 'merge')).toThrow(
      /merge failed \(500\): Request failed/,
    );
  });
});

describe('asArray', () => {
  it('returns arrays as-is and non-arrays as empty', () => {
    expect(asArray([{ a: 1 }])).toEqual([{ a: 1 }]);
    expect(asArray({ message: 'nope' })).toEqual([]);
    expect(asArray(null)).toEqual([]);
  });
});

describe('extractErrorMessage', () => {
  it('prefers message then error fields', () => {
    expect(extractErrorMessage({ message: 'a' })).toBe('a');
    expect(extractErrorMessage({ error: 'b' })).toBe('b');
    expect(extractErrorMessage({ error_description: 'c' })).toBe('c');
  });
});

describe('page cursors (ADR-0323)', () => {
  it('takes only the page parameter from a Link rel=next entry', () => {
    const resp: ForgeHttpResponse = {
      status: 200,
      body: [],
      headers: [
        [
          'link',
          '<https://api.github.com/repos/a/b/pulls?page=2&per_page=100>; rel="next", <https://api.github.com/repos/a/b/pulls?page=9>; rel="last"',
        ],
      ],
    };
    expect(pageCursorFromLinkHeader(resp)).toEqual([['page', '2']]);
  });

  it('reads the header case-insensitively and refuses a cursor that is no page number', () => {
    expect(
      pageCursorFromLinkHeader({
        status: 200,
        body: [],
        headers: [['LINK', '<https://x/y?page=3>; rel="next"']],
      }),
    ).toEqual([['page', '3']]);
    expect(pageCursorFromLinkHeader({ status: 200, body: [], headers: [] })).toBeNull();
    expect(
      pageCursorFromLinkHeader({
        status: 200,
        body: [],
        headers: [['link', '<https://x/y?page=abc>; rel="next"']],
      }),
    ).toBeNull();
    expect(
      pageCursorFromLinkHeader({
        status: 200,
        body: [],
        headers: [['link', '<not a url?page=2>; rel="next"']],
      }),
    ).toBeNull();
  });

  it('takes the parameter, never the destination, from a next URL', () => {
    // A hostile cursor may name any page value; it can never move the request
    // off the path and host the proxy pinned.
    expect(pageCursorFromUrl('https://api.bitbucket.org/2.0/x?page=4')).toEqual([['page', '4']]);
    expect(pageCursorFromUrl('https://evil.example/collect?page=4')).toEqual([['page', '4']]);
    expect(pageCursorFromUrl('https://evil.example/collect')).toBeNull();
    expect(pageCursorFromUrl('')).toBeNull();
  });

  it("reads GitLab's X-Next-Page and stops on an empty one", () => {
    expect(
      pageCursorFromHeader(
        { status: 200, body: [], headers: [['x-next-page', '2']] },
        'x-next-page',
      ),
    ).toEqual([['page', '2']]);
    expect(
      pageCursorFromHeader(
        { status: 200, body: [], headers: [['x-next-page', '']] },
        'x-next-page',
      ),
    ).toBeNull();
    expect(pageCursorFromHeader({ status: 200, body: [] }, 'x-next-page')).toBeNull();
  });

  it('merges a cursor onto the query already sent', () => {
    expect(
      mergeQuery(
        [
          ['state', 'open'],
          ['page', '1'],
        ],
        [['page', '2']],
      ),
    ).toEqual([
      ['state', 'open'],
      ['page', '2'],
    ]);
  });
});

describe('collectPages (ADR-0323)', () => {
  function pagedBody() {
    return (resp: ForgeHttpResponse) => asArray(asRecord(resp.body).values);
  }

  it('follows the host cursor to the end and joins the pages', async () => {
    const seen: string[] = [];
    const rows = await collectPages(
      async (query) => {
        seen.push(query.map(([k, v]) => `${k}=${v}`).join('&'));
        const page = Number(query.find(([k]) => k === 'page')?.[1] ?? '1');
        return {
          status: 200,
          body: { values: [`row-${page}`] },
          headers:
            page < 3
              ? [['link', `<https://host/x?page=${page + 1}>; rel="next"`]]
              : ([] as Array<[string, string]>),
        };
      },
      [['page', '1']],
      pageCursorFromLinkHeader,
      pagedBody(),
    );
    // The last page names no next page and the follower stops on the host's
    // own word, not on a count of its own.
    expect(seen).toEqual(['page=1', 'page=2', 'page=3']);
    expect(rows).toEqual(['row-1', 'row-2', 'row-3']);
  });

  it('stops at the caller limit', async () => {
    let calls = 0;
    const rows = await collectPages(
      async () => {
        calls += 1;
        return {
          status: 200,
          body: { values: [calls, calls + 100] },
          headers: [['link', '<https://host/x?page=2>; rel="next"']],
        };
      },
      [],
      pageCursorFromLinkHeader,
      pagedBody(),
      3,
    );
    expect(rows).toEqual([1, 101, 2]);
    expect(calls).toBe(2);
  });

  it('stops at the loop guard when a cursor never ends', async () => {
    const rows = await collectPages(
      async () => ({
        status: 200,
        body: { values: ['row'] },
        headers: [['link', '<https://host/x?page=2>; rel="next"']],
      }),
      [],
      pageCursorFromLinkHeader,
      pagedBody(),
    );
    expect(rows).toHaveLength(FORGE_PAGE_CEILING);
  });

  it('asks for the caller limit or the shared page size', () => {
    expect(pageSize()).toBe('100');
    expect(pageSize(20)).toBe('20');
    expect(pageSize(5000)).toBe('100');
  });
});
