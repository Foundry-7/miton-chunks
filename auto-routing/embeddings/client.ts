import type { EmbeddingClient, EmbeddingConfig, EmbeddingHost, EmbeddingResult } from './types';
import { DEFAULT_EMBEDDING_CONFIG } from './types';
import { LruCache } from './lru';
import {
  embeddingCacheKey,
  resolveOllamaEmbeddingIdentity,
  type EmbeddingIdentity,
} from './identity';

/**
 * ADR-0262 — default bound for the per-client embedding cache. The
 * QuickSwitcher re-embeds on every keystroke and the indexer re-embeds
 * unchanged chunks; 128 recent inputs covers both without holding much
 * memory (384-dim float vectors ≈ 1.5 KB each).
 */
export const DEFAULT_EMBEDDING_CACHE_SIZE = 128;

interface EmbeddingClientOptions {
  config?: Partial<EmbeddingConfig>;
  fetchImpl?: typeof fetch;
  probeImpl?: ProbeFn;
}

export type ProbeFn = (url: string, timeoutMs: number, fetchImpl: typeof fetch) => Promise<boolean>;

const DEFAULT_PROBE: ProbeFn = async (url, timeoutMs, fetchImpl) => {
  if (typeof fetchImpl !== 'function') return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

export async function probeOllama(
  url: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  return DEFAULT_PROBE(url, timeoutMs, fetchImpl);
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) {
    throw new Error(`Vector length mismatch: ${a.length} vs ${b.length}`);
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return dot / denom;
}

class OllamaEmbeddingClient implements EmbeddingClient {
  readonly host: EmbeddingHost = 'ollama';
  readonly model: string;
  readonly dimension: number;
  readonly identity: EmbeddingIdentity;
  private readonly url: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly cache: LruCache<string, EmbeddingResult>;
  private ready: boolean;

  constructor(
    identity: EmbeddingIdentity,
    timeoutMs: number,
    fetchImpl: typeof fetch,
    cacheSize: number = DEFAULT_EMBEDDING_CACHE_SIZE,
  ) {
    this.identity = identity;
    this.model = identity.model;
    this.dimension = identity.dimension;
    this.url = identity.endpoint;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
    this.cache = new LruCache<string, EmbeddingResult>(cacheSize);
    this.ready = true;
  }

  async embed(input: string): Promise<Float32Array> {
    const result = await this.embedWithTiming(input);
    if (result.durationMs > this.timeoutMs) {
      console.warn(`Ollama embedding exceeded ${this.timeoutMs}ms (${result.durationMs}ms)`);
    }
    return result.vector;
  }

  async embedWithTiming(input: string): Promise<EmbeddingResult> {
    // ADR-0262 — serve repeat inputs from the LRU so keystroke-driven
    // re-embedding and unchanged-chunk re-indexing skip the round trip.
    const cacheKey = embeddingCacheKey(this.identity, input);
    const cached = this.cache.get(cacheKey);
    if (cached !== undefined) {
      return { ...cached, durationMs: 0 };
    }
    const result = await this.fetchEmbedding(input);
    this.cache.set(cacheKey, result);
    return result;
  }

  private async fetchEmbedding(input: string): Promise<EmbeddingResult> {
    const start = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(`${this.url}/api/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...this.identity.options, model: this.model, prompt: input }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!response.ok) {
        throw new Error(`Ollama returned ${response.status}: ${response.statusText}`);
      }
      const data = (await response.json()) as { embedding?: number[] };
      if (!data.embedding) {
        throw new Error('Ollama response missing embedding field');
      }
      const vector = new Float32Array(data.embedding);
      if (vector.length !== this.dimension) {
        throw new Error(
          `Ollama embedding dimension mismatch: expected ${this.dimension}, got ${vector.length}`,
        );
      }
      return {
        vector,
        host: 'ollama',
        model: this.model,
        dimension: vector.length,
        identity: this.identity,
        durationMs: Date.now() - start,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async embedBatch(inputs: string[]): Promise<Float32Array[]> {
    // ADR-0262 — embed concurrently; the LRU dedupes repeated inputs so a
    // batch of overlapping chunks does not fan out redundant requests.
    const results = await Promise.all(inputs.map((input) => this.embed(input)));
    return results;
  }

  isReady(): boolean {
    return this.ready;
  }

  dispose(): void {
    this.ready = false;
    this.cache.clear();
  }
}

// Logged once per process (not per-call) the first time any
// `HashFallbackEmbeddingClient` produces a vector, so degraded mode
// is visible in logs instead of silently returning
// plausible-looking-but-semantically-empty vectors.
let hashFallbackWarningLogged = false;

function warnHashFallbackOnce(model: string): void {
  if (hashFallbackWarningLogged) return;
  hashFallbackWarningLogged = true;
  console.warn(
    `[@miton/embeddings] No real embedding backend is available (model "${model}"). ` +
      'Falling back to a deterministic hash-based pseudo-embedding with no semantic ' +
      'content. Cosine similarity against these vectors is meaningless — hybrid/vector ' +
      'search should be skipped or deprioritised in favour of keyword/FTS search while ' +
      'this fallback is active (see EmbeddingClient.isDegraded).',
  );
}

/**
 * Historically named `TransformersEmbeddingClient`, but it never
 * actually ran a Transformers model — it hashes the input text into
 * a deterministic pseudo-vector. Renamed to be honest about what it
 * does. `host` is kept as `"transformers"` (see `EmbeddingHost`) so
 * config/persisted-preference values referencing that host string
 * keep working; only the internal class identity changed, and this
 * class is not imported outside this file (selection happens via
 * `createEmbeddingClient()`), so the rename does not affect the
 * package's public API.
 */
class HashFallbackEmbeddingClient implements EmbeddingClient {
  readonly host: EmbeddingHost = 'transformers';
  readonly model: string;
  readonly dimension = 384 as const;
  readonly isDegraded = true as const;
  private ready: boolean;

  constructor(model: string) {
    this.model = model;
    this.ready = true;
  }

  async embed(input: string): Promise<Float32Array> {
    warnHashFallbackOnce(this.model);
    const hash = await hashString(input);
    return hashToVector(hash, this.dimension);
  }

  async embedBatch(inputs: string[]): Promise<Float32Array[]> {
    return Promise.all(inputs.map((i) => this.embed(i)));
  }

  isReady(): boolean {
    return this.ready;
  }

  dispose(): void {
    this.ready = false;
  }
}

class NoneEmbeddingClient implements EmbeddingClient {
  readonly host: EmbeddingHost = 'none';
  readonly model = 'none';
  readonly dimension = 384 as const;

  async embed(_input: string): Promise<Float32Array> {
    return new Float32Array(this.dimension);
  }

  async embedBatch(inputs: string[]): Promise<Float32Array[]> {
    return inputs.map(() => new Float32Array(this.dimension));
  }

  isReady(): boolean {
    return false;
  }

  dispose(): void {}
}

async function hashString(input: string): Promise<number> {
  const text = new TextEncoder().encode(input);
  const buffer = await crypto.subtle.digest('SHA-256', text);
  const view = new DataView(buffer);
  return Number(view.getBigUint64(0, false));
}

function hashToVector(seed: number, dimension: number): Float32Array {
  const vec = new Float32Array(dimension);
  let state = seed;
  for (let i = 0; i < dimension; i++) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    vec[i] = (state / 0x7fffffff) * 2 - 1;
  }
  let norm = 0;
  for (let i = 0; i < dimension; i++) {
    norm += (vec[i] ?? 0) * (vec[i] ?? 0);
  }
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < dimension; i++) {
      vec[i] = (vec[i] ?? 0) / norm;
    }
  }
  return vec;
}

export async function createEmbeddingClient(
  options: EmbeddingClientOptions = {},
): Promise<EmbeddingClient> {
  const config: EmbeddingConfig = {
    ...DEFAULT_EMBEDDING_CONFIG,
    ...options.config,
  };
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const probe = options.probeImpl ?? DEFAULT_PROBE;

  const wantsOllama = config.host === 'ollama' || config.host === 'auto';
  if (wantsOllama) {
    const reachable = await probe(config.ollamaUrl, config.timeoutMs, fetchImpl);
    if (reachable) {
      const identity = await resolveOllamaEmbeddingIdentity(
        config.ollamaUrl,
        config.model,
        config.options,
        fetchImpl,
        config.timeoutMs,
      );
      if (identity !== null) {
        return new OllamaEmbeddingClient(identity, config.timeoutMs, fetchImpl);
      }
    }
  }

  if (config.host === 'transformers' || config.host === 'auto') {
    return new HashFallbackEmbeddingClient(config.model);
  }

  return new NoneEmbeddingClient();
}
