import { describe, it, expect } from 'vitest';
import { parseSSE, buildProviderError } from './utils';

/**
 * A Response whose body reader yields scripted chunks. `pendingRead`
 * resolves when the reader is asked to read, letting the test abort the
 * signal while a read is outstanding — the C49 mid-token case.
 */
function scriptedResponse(chunks: Uint8Array[]): {
  response: Response;
  pendingRead: Promise<void>;
  cancelCalls: () => number;
} {
  let cancelCalls = 0;
  let resolvePending: (() => void) | undefined;
  const pendingRead = new Promise<void>((resolve) => {
    resolvePending = resolve;
  });
  const reader = {
    read: async (): Promise<{ done: boolean; value?: Uint8Array }> => {
      resolvePending?.();
      resolvePending = undefined;
      if (chunks.length === 0) return { done: true };
      return { done: false, value: chunks.shift() };
    },
    cancel: async () => {
      cancelCalls += 1;
    },
    releaseLock: () => {},
  };
  const body = {
    getReader: () => reader,
  };
  return {
    response: { body } as unknown as Response,
    pendingRead,
    cancelCalls: () => cancelCalls,
  };
}

describe('parseSSE (C49 — mid-token abort)', () => {
  it('yields data events in order', async () => {
    const { response } = scriptedResponse([
      new TextEncoder().encode('data: first\n\n'),
      new TextEncoder().encode('data: second\n\n'),
    ]);
    const events: string[] = [];
    for await (const raw of parseSSE(response)) events.push(raw);
    expect(events).toEqual(['first', 'second']);
  });

  it('stops promptly and cancels the reader when the signal aborts between chunks', async () => {
    const { response, pendingRead, cancelCalls } = scriptedResponse([
      new TextEncoder().encode('data: first\n\n'),
      new TextEncoder().encode('data: second\n\n'),
    ]);
    const controller = new AbortController();

    const collected: string[] = [];
    const run = (async () => {
      for await (const raw of parseSSE(response, controller.signal)) collected.push(raw);
    })();

    // Wait for the first read to be consumed (chunk one yielded),
    // then abort mid-stream — before the second chunk is read.
    await pendingRead;
    await Promise.resolve();
    controller.abort();

    await run;
    expect(collected).toEqual(['first']);
    expect(cancelCalls()).toBeGreaterThanOrEqual(1);
  });

  it('returns immediately when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const { response } = scriptedResponse([new TextEncoder().encode('data: nope\n\n')]);
    const events: string[] = [];
    for await (const raw of parseSSE(response, controller.signal)) events.push(raw);
    expect(events).toEqual([]);
  });
});

describe('buildProviderError', () => {
  it('marks OpenCode monthly usage limits as not retryable even on HTTP 429', async () => {
    const error = await buildProviderError(
      { status: 429, statusText: 'Too Many Requests' } as Response,
      JSON.stringify({
        error: {
          message: 'Monthly usage limit reached. Resets in 15 days.',
        },
      }),
    );
    expect(error.retryable).toBe(false);
    expect(error.message).toContain('Monthly usage limit reached');
  });

  it('keeps a plain 429 rate limit retryable', async () => {
    const error = await buildProviderError(
      { status: 429, statusText: 'Too Many Requests' } as Response,
      JSON.stringify({ error: { message: 'rate limited, retry later' } }),
    );
    expect(error.retryable).toBe(true);
  });

  it.each(['upstream unavailable', '[REDACTED:provider-body]', ''])(
    'keeps a non-JSON body as a safe diagnostic: %s',
    async (body) => {
      const error = await buildProviderError(
        { status: 502, statusText: 'Bad Gateway' } as Response,
        body,
      );
      expect(error.message).toBe(body === '' ? '502 Bad Gateway' : body);
      expect(error.retryable).toBe(true);
    },
  );
});
