import type { EmbeddingIdentity } from './identity';

export type EmbeddingHost = 'ollama' | 'transformers' | 'none';
export type EmbeddingDimension = number;

export interface EmbeddingConfig {
  host: EmbeddingHost | 'auto';
  model: string;
  ollamaUrl: string;
  cacheDir: string;
  timeoutMs: number;
  /** Options that can change the produced vectors and therefore the index identity. */
  options: Readonly<Record<string, unknown>>;
}

export const DEFAULT_EMBEDDING_CONFIG: EmbeddingConfig = {
  host: 'auto',
  model: 'nomic-embed-text',
  ollamaUrl: 'http://127.0.0.1:11434',
  cacheDir: '',
  timeoutMs: 5000,
  options: {},
};

export interface EmbeddingResult {
  vector: Float32Array;
  host: EmbeddingHost;
  model: string;
  dimension: EmbeddingDimension;
  /** Present for real Ollama vectors; degraded and unavailable clients omit it. */
  identity?: EmbeddingIdentity;
  durationMs: number;
}

export interface EmbeddingClient {
  host: EmbeddingHost;
  model: string;
  dimension: EmbeddingDimension;
  /** Compatibility identity of vectors produced by this client, when semantic. */
  readonly identity?: EmbeddingIdentity;
  /**
   * True when this client does not produce real semantic
   * embeddings — e.g. the hash-based fallback used when no local
   * embedding model is available. Vectors are still
   * dimension-correct and deterministic, but carry no actual
   * semantic content, so cosine-similarity results are meaningless.
   * Consumers (hybrid search, classification) should check this and
   * prefer keyword/FTS-only ranking when it is `true`. Optional and
   * defaults to falsy for clients that don't set it, so existing
   * implementers of this interface are unaffected.
   */
  readonly isDegraded?: boolean;
  embed(input: string): Promise<Float32Array>;
  embedBatch(inputs: string[]): Promise<Float32Array[]>;
  isReady(): boolean;
  dispose(): void;
}

export interface OllamaEmbedRequest {
  model: string;
  prompt: string;
}

export interface OllamaEmbedResponse {
  embedding: number[];
}
