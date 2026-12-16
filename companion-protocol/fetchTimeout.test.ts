import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchWithCompanionTimeout, withCompanionTimeout } from './fetchTimeout';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('fetchWithCompanionTimeout', () => {
  it('aborts a stalled connection at the configured deadline', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true,
          });
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const pending = fetchWithCompanionTimeout('https://relay.example.test/healthz', {}, 1_000);
    const rejection = expect(pending).rejects.toThrow('aborted');
    await vi.advanceTimersByTimeAsync(1_000);
    await rejection;
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it('forwards caller cancellation without replacing the request contract', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true,
          });
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const pending = fetchWithCompanionTimeout(
      'https://relay.example.test/healthz',
      { method: 'GET', signal: controller.signal },
      10_000,
    );
    const rejection = expect(pending).rejects.toThrow('aborted');
    controller.abort();
    await rejection;
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('GET');
    expect(fetchMock.mock.calls[0]?.[1]?.signal).not.toBe(controller.signal);
  });

  it('bounds a protocol handshake that never settles', async () => {
    vi.useFakeTimers();
    const pending = withCompanionTimeout(
      new Promise<void>(() => undefined),
      'handshake timed out',
      1_000,
    );
    const rejection = expect(pending).rejects.toThrow('handshake timed out');
    await vi.advanceTimersByTimeAsync(1_000);
    await rejection;
  });
});
