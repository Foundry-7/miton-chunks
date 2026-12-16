/** Versioned, language-neutral compatibility identity for stored embedding vectors. */
export const EMBEDDING_IDENTITY_VERSION = 1 as const;

export interface EmbeddingIdentityInput {
  model: string;
  revision: string | null;
  endpoint: string;
  deployment: string | null;
  dimension: number;
  options: Readonly<Record<string, unknown>>;
}

export interface EmbeddingIdentity extends EmbeddingIdentityInput {
  readonly version: typeof EMBEDDING_IDENTITY_VERSION;
}

/** Normalise an HTTP(S) endpoint without allowing credentials, queries or fragments. */
export function normaliseEmbeddingEndpoint(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch (error) {
    throw new Error(
      `Invalid embedding endpoint: ${error instanceof Error ? error.message : error}`,
    );
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0
  ) {
    throw new Error('Embedding endpoint must be an HTTP(S) URL without credentials or fragments');
  }
  const path = parsed.pathname.replace(/\/+$/, '');
  parsed.pathname = path || '/';
  return parsed.toString().replace(/\/$/, '');
}

/** Create the canonical identity pinned by both TypeScript and Rust consumers. */
export function createEmbeddingIdentity(input: EmbeddingIdentityInput): EmbeddingIdentity {
  const model = input.model.trim();
  if (model.length === 0) throw new Error('Embedding model is required');
  if (!Number.isSafeInteger(input.dimension) || input.dimension <= 0) {
    throw new Error('Embedding dimension must be a positive safe integer');
  }
  return {
    version: EMBEDDING_IDENTITY_VERSION,
    model,
    revision: normaliseOptionalIdentityPart(input.revision),
    endpoint: normaliseEmbeddingEndpoint(input.endpoint),
    deployment: normaliseOptionalIdentityPart(input.deployment),
    dimension: input.dimension,
    options: canonicaliseOptions(input.options),
  };
}

/** Stable serialisation used as the cache key and persisted index identity. */
export function embeddingIdentityKey(identity: EmbeddingIdentity): string {
  return `{"version":${identity.version},"model":${JSON.stringify(identity.model)},"revision":${JSON.stringify(identity.revision)},"endpoint":${JSON.stringify(identity.endpoint)},"deployment":${JSON.stringify(identity.deployment)},"dimension":${identity.dimension},"options":${stableStringify(identity.options)}}`;
}

/** Cache entries are scoped to the full compatibility identity, never text alone. */
export function embeddingCacheKey(identity: EmbeddingIdentity, input: string): string {
  return `${embeddingIdentityKey(identity)}\u0000${input}`;
}

/**
 * Resolve the one embedding configuration from explicit Ollama metadata.
 * Missing dimensions or model revision/digest fail closed to lexical-only search.
 */
export async function resolveOllamaEmbeddingIdentity(
  endpoint: string,
  model: string,
  options: Readonly<Record<string, unknown>>,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 5_000,
): Promise<EmbeddingIdentity | null> {
  const normalisedEndpoint = normaliseEmbeddingEndpoint(endpoint);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const versionPayload = fetchImpl(`${normalisedEndpoint}/api/version`, {
      signal: controller.signal,
    })
      .then(async (response) => (response.ok ? response.json().catch(() => null) : null))
      .catch(() => null);
    const [showResponse, version] = await Promise.all([
      fetchImpl(`${normalisedEndpoint}/api/show`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: model }),
        signal: controller.signal,
      }),
      versionPayload,
    ]);
    if (!showResponse.ok) return null;
    const show: unknown = await showResponse.json();
    if (!isRecord(show)) return null;
    const capabilities = stringArray(show.capabilities);
    if (capabilities !== null && !capabilities.includes('embedding')) return null;
    const modelInfo = isRecord(show.model_info) ? show.model_info : {};
    const dimension = embeddingDimension(modelInfo);
    const revision = identityString(show.digest) ?? identityString(show.revision);
    if (dimension === null || revision === null) return null;
    const deployment = identityString(version);
    return createEmbeddingIdentity({
      model,
      revision,
      endpoint: normalisedEndpoint,
      deployment,
      dimension,
      options,
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function embeddingDimension(modelInfo: Readonly<Record<string, unknown>>): number | null {
  for (const suffix of ['embedding_length', 'embedding_dimension', 'dimensions']) {
    for (const key of Object.keys(modelInfo).sort()) {
      if (!key.endsWith(`.${suffix}`)) continue;
      const value = modelInfo[key];
      if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
    }
  }
  return null;
}

function stringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function identityString(value: unknown): string | null {
  if (isRecord(value)) return identityString(value.version);
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normaliseOptionalIdentityPart(value: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed.length === 0 ? null : trimmed;
}

function canonicaliseOptions(options: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const canonical = canonicaliseValue(options);
  if (typeof canonical !== 'object' || canonical === null || Array.isArray(canonical)) {
    throw new Error('Embedding options must be an object');
  }
  return canonical as Record<string, unknown>;
}

function canonicaliseValue(value: unknown): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Embedding options must contain finite numbers');
    return value;
  }
  if (Array.isArray(value)) return value.map(canonicaliseValue);
  if (typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const child = (value as Record<string, unknown>)[key];
      if (child !== undefined) output[key] = canonicaliseValue(child);
    }
    return output;
  }
  throw new Error('Embedding options must be JSON-serialisable');
}

function stableStringify(value: unknown): string {
  return JSON.stringify(canonicaliseValue(value));
}
