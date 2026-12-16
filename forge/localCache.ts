/**
 * Local-provider KV-cache support probe (ADR-0138 / Phase 5.23.1).
 *
 * Pure-TS HTTP OPTIONS against llama.cpp / vLLM / Ollama. Non-blocking at
 * call sites — adapters register once and cache the result on Forgemind.
 */

export type LocalCacheSupport =
  | {
      readonly supported: true;
      readonly provider: 'llamaCpp' | 'vllm' | 'ollama';
      readonly method: string;
    }
  | { readonly supported: false; readonly reason: string };

export type FetchLike = (
  input: string,
  init?: { method?: string; signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

function headerOrBodyMentions(haystack: string, needle: string): boolean {
  return haystack.toLowerCase().includes(needle.toLowerCase());
}

/** True when `/api/version` answers like Ollama — identifies the server. */
async function servesOllamaVersion(
  root: string,
  fetchImpl: FetchLike,
  signal?: AbortSignal,
): Promise<boolean> {
  const response = await fetchImpl(`${root}/api/version`, { method: 'GET', signal }).catch(
    () => null,
  );
  if (!response?.ok) return false;
  const body = await response.text().catch(() => '');
  return headerOrBodyMentions(body, '"version"');
}

/**
 * Probe whether a local inference server exposes a KV / prefix-cache knob.
 * Network errors and unknown providers return `supported: false` (graceful).
 */
export async function probeLocalCacheSupport(
  providerType: string,
  baseUrl: string,
  fetchImpl: FetchLike = fetch as FetchLike,
  signal?: AbortSignal,
): Promise<LocalCacheSupport> {
  const root = baseUrl.replace(/\/+$/, '');
  const kind = providerType.toLowerCase();

  try {
    if (kind === 'ollama') {
      const response = await fetchImpl(`${root}/api/chat`, { method: 'OPTIONS', signal });
      const body = await response.text().catch(() => '');
      const allow = response.headers.get('allow') ?? '';
      const blob = `${allow}\n${body}`;
      if (headerOrBodyMentions(blob, 'keep_alive')) {
        return { supported: true, provider: 'ollama', method: 'keep_alive' };
      }
      // Real Ollama builds do not echo request-body params on OPTIONS, so the
      // token check alone reports every live server as unsupported. Fall back
      // to *identifying* the server: `/api/version` is Ollama-specific, and
      // `keep_alive` is part of Ollama's stable chat API. This proves which
      // server is answering — it is not a guess about an unknown one.
      if (await servesOllamaVersion(root, fetchImpl, signal)) {
        return { supported: true, provider: 'ollama', method: 'keep_alive' };
      }
      return { supported: false, reason: 'Ollama chat endpoint did not advertise keep_alive' };
    }

    if (kind === 'vllm') {
      const response = await fetchImpl(`${root}/v1/completions`, { method: 'OPTIONS', signal });
      const body = await response.text().catch(() => '');
      const allow = response.headers.get('allow') ?? '';
      const blob = `${allow}\n${body}`;
      if (headerOrBodyMentions(blob, 'prefix') || headerOrBodyMentions(blob, 'kv_cache')) {
        return { supported: true, provider: 'vllm', method: 'prefix' };
      }
      // Deliberately no liveness fallback here: on vLLM, prefix caching is a
      // server launch flag (`--enable-prefix-caching`), so a reachable
      // OpenAI-compatible endpoint proves nothing about it. Reporting
      // unsupported is the honest answer.
      return {
        supported: false,
        reason:
          'vLLM completions endpoint did not advertise prefix cache (start vLLM with --enable-prefix-caching)',
      };
    }

    if (kind === 'llamacpp' || kind === 'llama.cpp' || kind === 'llamaCpp') {
      const response = await fetchImpl(`${root}/completion`, { method: 'OPTIONS', signal });
      const body = await response.text().catch(() => '');
      const allow = response.headers.get('allow') ?? '';
      const blob = `${allow}\n${body}`;
      if (headerOrBodyMentions(blob, 'cache_prompt')) {
        return { supported: true, provider: 'llamaCpp', method: 'cache_prompt' };
      }
      // `/props` is llama.cpp-server specific and reports its generation
      // settings, which name `cache_prompt` — a capability read, not a guess.
      const props = await fetchImpl(`${root}/props`, { method: 'GET', signal }).catch(() => null);
      if (props?.ok) {
        const propsBody = await props.text().catch(() => '');
        if (
          headerOrBodyMentions(propsBody, 'cache_prompt') ||
          headerOrBodyMentions(propsBody, 'default_generation_settings')
        ) {
          return { supported: true, provider: 'llamaCpp', method: 'cache_prompt' };
        }
      }
      return {
        supported: false,
        reason: 'llama.cpp completion endpoint did not advertise cache_prompt',
      };
    }

    return { supported: false, reason: `Unknown local provider type: ${providerType}` };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { supported: false, reason: `Probe failed: ${message}` };
  }
}

/** Default keep-alive TTL emitted for Ollama when cache support is confirmed. */
export const DEFAULT_OLLAMA_KEEP_ALIVE = '5m';
