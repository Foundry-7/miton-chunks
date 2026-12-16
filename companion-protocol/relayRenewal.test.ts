import { describe, expect, it, vi } from 'vitest';

import { renewRelayCandidate } from './relayRenewal';

describe('renewRelayCandidate', () => {
  it('rotates a hosted bearer without changing relay routing', async () => {
    const fetcher = vi.fn(async () =>
      Response.json({
        grant: 'g'.repeat(60),
        refreshToken: 'r'.repeat(60),
        expiresAt: 9_000,
        planClass: 'community',
      }),
    );
    const candidate = await renewRelayCandidate(
      {
        transport: 'hosted-relay',
        endpoint: 'wss://relay.example.com/v1/tunnel/server-123',
        serverId: 'server-123',
        priority: 20,
        grant: 'old-grant',
        refreshToken: 'server-123.old-refresh-token-value-that-is-long',
      },
      fetcher,
    );
    expect(fetcher).toHaveBeenCalledWith(
      'https://relay.example.com/v1/grants/refresh',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(candidate).toMatchObject({
      endpoint: 'wss://relay.example.com/v1/tunnel/server-123',
      grant: 'g'.repeat(60),
      refreshToken: 'r'.repeat(60),
    });
  });

  it('uses the bounded companion fetch when no fetcher is supplied', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        grant: 'g'.repeat(60),
        refreshToken: 'r'.repeat(60),
        expiresAt: 9_000,
        planClass: 'community',
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await renewRelayCandidate({
      transport: 'hosted-relay',
      endpoint: 'wss://relay.example.com/v1/tunnel/server-123',
      serverId: 'server-123',
      priority: 20,
      refreshToken: 'server-123.refresh-token-value-that-is-long',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://relay.example.com/v1/grants/refresh',
      expect.objectContaining({ method: 'POST', signal: expect.any(AbortSignal) }),
    );
  });
});
