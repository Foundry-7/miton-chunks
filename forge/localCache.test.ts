import { describe, it, expect, vi } from 'vitest';
import { probeLocalCacheSupport, type FetchLike } from './localCache';

function mockFetch(opts: {
  ok?: boolean;
  status?: number;
  body?: string;
  allow?: string;
}): FetchLike {
  return vi.fn(async () => ({
    ok: opts.ok ?? true,
    status: opts.status ?? 200,
    headers: {
      get: (name: string) => (name.toLowerCase() === 'allow' ? (opts.allow ?? null) : null),
    },
    text: async () => opts.body ?? '',
  })) as unknown as FetchLike;
}

describe('probeLocalCacheSupport', () => {
  it('returns supported for Ollama when keep_alive is advertised', async () => {
    const fetchImpl = mockFetch({ body: 'keep_alive', ok: true });
    const result = await probeLocalCacheSupport('ollama', 'http://localhost:11434', fetchImpl);
    expect(result).toEqual({
      supported: true,
      provider: 'ollama',
      method: 'keep_alive',
    });
  });

  it('returns supported for vLLM when prefix is advertised', async () => {
    const fetchImpl = mockFetch({ body: '{"prefix":true}', ok: true });
    const result = await probeLocalCacheSupport('vllm', 'http://localhost:8000', fetchImpl);
    expect(result).toEqual({ supported: true, provider: 'vllm', method: 'prefix' });
  });

  it('returns supported for llama.cpp when cache_prompt is advertised', async () => {
    const fetchImpl = mockFetch({ allow: 'POST, OPTIONS', body: 'cache_prompt' });
    const result = await probeLocalCacheSupport('llamaCpp', 'http://localhost:8080', fetchImpl);
    expect(result).toEqual({
      supported: true,
      provider: 'llamaCpp',
      method: 'cache_prompt',
    });
  });

  it('returns unsupported when a provider does not advertise the cache capability', async () => {
    const fetchImpl = mockFetch({ ok: true, body: '' });
    await expect(
      probeLocalCacheSupport('ollama', 'http://localhost:11434', fetchImpl),
    ).resolves.toEqual({
      supported: false,
      reason: 'Ollama chat endpoint did not advertise keep_alive',
    });
    await expect(
      probeLocalCacheSupport('vllm', 'http://localhost:8000', fetchImpl),
    ).resolves.toEqual({
      supported: false,
      reason:
        'vLLM completions endpoint did not advertise prefix cache (start vLLM with --enable-prefix-caching)',
    });
    await expect(
      probeLocalCacheSupport('llamaCpp', 'http://localhost:8080', fetchImpl),
    ).resolves.toEqual({
      supported: false,
      reason: 'llama.cpp completion endpoint did not advertise cache_prompt',
    });
  });

  it('identifies a live Ollama server when OPTIONS does not echo keep_alive', async () => {
    // Real Ollama builds answer OPTIONS with nothing useful; `/api/version` is
    // what actually proves which server is on the other end.
    const fetchImpl = vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => (url.endsWith('/api/version') ? '{"version":"0.5.7"}' : ''),
    })) as unknown as FetchLike;
    await expect(
      probeLocalCacheSupport('ollama', 'http://localhost:11434', fetchImpl),
    ).resolves.toEqual({ supported: true, provider: 'ollama', method: 'keep_alive' });
  });

  it('does not claim Ollama support when /api/version is not Ollama', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => '<html>proxy</html>',
    })) as unknown as FetchLike;
    await expect(
      probeLocalCacheSupport('ollama', 'http://localhost:11434', fetchImpl),
    ).resolves.toEqual({
      supported: false,
      reason: 'Ollama chat endpoint did not advertise keep_alive',
    });
  });

  it('reads cache_prompt off the llama.cpp /props endpoint', async () => {
    const fetchImpl = vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () =>
        url.endsWith('/props') ? '{"default_generation_settings":{"cache_prompt":true}}' : '',
    })) as unknown as FetchLike;
    await expect(
      probeLocalCacheSupport('llamaCpp', 'http://localhost:8080', fetchImpl),
    ).resolves.toEqual({ supported: true, provider: 'llamaCpp', method: 'cache_prompt' });
  });

  it('returns unsupported for unknown providers', async () => {
    const result = await probeLocalCacheSupport(
      'anthropic',
      'https://api.anthropic.com',
      mockFetch({}),
    );
    expect(result.supported).toBe(false);
  });

  it('returns unsupported on network error', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as FetchLike;
    const result = await probeLocalCacheSupport('ollama', 'http://localhost:11434', fetchImpl);
    expect(result).toEqual({
      supported: false,
      reason: 'Probe failed: ECONNREFUSED',
    });
  });
});
