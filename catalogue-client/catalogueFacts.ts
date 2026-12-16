/**
 * Signed Miton catalogue facts (ADR-0281).
 *
 * Pure schema, canonical bytes, Ed25519 sign/verify, last-known-good cache,
 * and the models.dev → Miton facts mapper. No I/O — the Worker, desktop, and
 * CLI own fetch and persistence. Logos are never part of this artefact
 * (ADR-0205). Class B overlays (OpenRouter / Hugging Face) are optional fields
 * on the schema so a later ToS-cleared publish can fill them; v1 emitters
 * omit them.
 */

export const CATALOGUE_FACTS_SCHEMA_VERSION = 1 as const;
export const CATALOGUE_FACTS_URL = 'https://catalogue.example.com/v1/facts.json';
export const CATALOGUE_FACTS_HEALTH_URL = 'https://catalogue.example.com/v1/health';
export const CATALOGUE_FACTS_PUBLIC_KEY_ID = 'miton-facts-key-1';
export const CATALOGUE_FACTS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const CATALOGUE_FACTS_MIN_PROVIDERS = 50;

/** SPKI (SubjectPublicKeyInfo) base64 for the current Miton facts key. */
export const CATALOGUE_FACTS_PUBLIC_KEYS: Readonly<Record<string, string>> = {
  [CATALOGUE_FACTS_PUBLIC_KEY_ID]: 'MCowBQYDK2VwAyEA2pSh7OcM/PFV2GCvm0HHAtFNUuPf9ztnMNivzAkKvHE=', // gitleaks:allow: public SPKI verification key
  /** Production Worker `FACTS_PUBLIC_KEY_ID`. Key-1 remains the test fixture. */
  'miton-facts-key-2': 'MCowBQYDK2VwAyEAQuiNHUjoIByBjZqsSz75AeE1IMu/znjA3uYcAAfGST0=', // gitleaks:allow: public SPKI verification key
};

export type CatalogueFactsSourceId =
  | 'models.dev'
  | 'openrouter'
  | 'artificial-analysis'
  | 'livebench'
  | 'lmarena'
  | 'huggingface-router'
  | 'huggingface-hub';

export interface CatalogueFactsSource {
  readonly id: CatalogueFactsSourceId;
  readonly url: string;
  readonly fetchedAt: string;
  readonly licence: string;
}

export interface CatalogueFactsProvider {
  readonly id: string;
  readonly name: string;
  readonly env: readonly string[];
  readonly npm: string;
  readonly api: string;
  readonly doc: string;
}

export type CatalogueFactsOverlaySource = 'openrouter' | 'huggingface-router' | 'huggingface-hub';

export interface CatalogueFactsOverlay {
  readonly source: CatalogueFactsOverlaySource;
  readonly observedAt: string;
  readonly costInput?: number | null;
  readonly costOutput?: number | null;
  readonly contextLimit?: number | null;
  readonly outputLimit?: number | null;
  readonly huggingFaceId?: string;
  readonly licence?: string;
}

/**
 * Public quality evidence carried by the signed facts feed.
 *
 * This deliberately mirrors the provenance fields Pathfinder consumes while
 * staying independent of the Pathfinder package. A facts publisher may
 * publish an AA observation mirrored by OpenRouter, a LiveBench result, an
 * LMArena result, or a local Miton evaluation without making the CLI call
 * those upstream services itself.
 */
export type CatalogueFactsQualitySource =
  'artificial-analysis' | 'livebench' | 'lmarena' | 'miton-eval';
export type CatalogueFactsQualityDimension =
  'code' | 'reasoning' | 'speed' | 'instructionFollowing';
export type CatalogueFactsQualityEvidenceKind = 'composite' | 'component';
export type CatalogueFactsQualityPublisher = 'benchmark' | 'lab' | 'provider' | 'local';

export interface CatalogueFactsQualityObservation {
  readonly source: CatalogueFactsQualitySource;
  readonly sourceLabel: string;
  readonly sourceUrl: string;
  readonly methodologyUrl: string;
  readonly retrievedAt: string;
  readonly sourceModel: string;
  readonly metric: string;
  readonly dimension: CatalogueFactsQualityDimension;
  readonly rawScore: number;
  readonly rawScale: string;
  readonly normalisedScore: number;
  readonly sampleSize: number | null;
  readonly evidenceKind?: CatalogueFactsQualityEvidenceKind;
  readonly publisher?: CatalogueFactsQualityPublisher;
  readonly benchmarkId?: string;
  readonly benchmarkWeight?: number;
  readonly indexVersion?: string;
  /** Lower values win when a source is available through multiple transports. */
  readonly sourcePriority?: number;
}

export interface CatalogueFactsModel {
  readonly id: string;
  readonly providerId: string;
  readonly name: string;
  readonly family: string;
  /** Stable upstream identity for provider routes with different names or ids. */
  readonly canonicalModelId?: string;
  readonly attachment: boolean;
  readonly reasoning: boolean;
  /** `null` means models.dev published nothing; `[]` means reasoning with no driveable controls. */
  readonly reasoningOptions: readonly unknown[] | null;
  readonly toolCall: boolean;
  readonly structuredOutput: boolean;
  readonly temperature: boolean;
  readonly openWeights: boolean;
  readonly modalities: {
    readonly input: readonly string[];
    readonly output: readonly string[];
  } | null;
  readonly contextLimit: number;
  readonly outputLimit: number;
  readonly costInput: number | null;
  readonly costOutput: number | null;
  readonly costCacheRead: number | null;
  readonly costCacheWrite: number | null;
  readonly releaseDate: string;
  readonly lastUpdated: string;
  readonly knowledge: string;
  readonly status: string;
  readonly licence: string;
  readonly overlays?: readonly CatalogueFactsOverlay[];
}

export interface CatalogueFactsSignature {
  readonly algorithm: 'ed25519';
  readonly publicKeyId: string;
  readonly signature: string;
}

export interface CatalogueFactsPayload {
  readonly schemaVersion: typeof CATALOGUE_FACTS_SCHEMA_VERSION;
  readonly generatedAt: string;
  readonly sources: readonly CatalogueFactsSource[];
  readonly providers: readonly CatalogueFactsProvider[];
  readonly models: readonly CatalogueFactsModel[];
  /** Optional central public-score evidence; absent on older bundles. */
  readonly qualityObservations?: readonly CatalogueFactsQualityObservation[];
}

export interface CatalogueFactsBundle extends CatalogueFactsPayload {
  readonly signature: CatalogueFactsSignature;
}

export class CatalogueFactsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CatalogueFactsValidationError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(obj: Record<string, unknown>, key: string, ctx: string): string {
  const val = obj[key];
  if (typeof val !== 'string' || val.length === 0) {
    throw new CatalogueFactsValidationError(`${ctx}: "${key}" must be a non-empty string.`);
  }
  return val;
}

function optionalString(obj: Record<string, unknown>, key: string, ctx: string): string {
  const val = obj[key];
  if (val === undefined || val === null) return '';
  if (typeof val !== 'string') {
    throw new CatalogueFactsValidationError(`${ctx}: "${key}" must be a string when present.`);
  }
  return val;
}

function requireBoolean(obj: Record<string, unknown>, key: string, ctx: string): boolean {
  const val = obj[key];
  if (typeof val !== 'boolean') {
    throw new CatalogueFactsValidationError(`${ctx}: "${key}" must be a boolean.`);
  }
  return val;
}

function requireFiniteNumber(obj: Record<string, unknown>, key: string, ctx: string): number {
  const val = obj[key];
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new CatalogueFactsValidationError(`${ctx}: "${key}" must be a finite number.`);
  }
  return val;
}

function optionalFiniteNumber(
  obj: Record<string, unknown>,
  key: string,
  ctx: string,
): number | null {
  const val = obj[key];
  if (val === undefined || val === null) return null;
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new CatalogueFactsValidationError(
      `${ctx}: "${key}" must be a finite number when present.`,
    );
  }
  return val;
}

function requireStringArray(obj: Record<string, unknown>, key: string, ctx: string): string[] {
  const val = obj[key];
  if (!Array.isArray(val) || !val.every((entry) => typeof entry === 'string')) {
    throw new CatalogueFactsValidationError(`${ctx}: "${key}" must be an array of strings.`);
  }
  return val;
}

const SOURCE_IDS: ReadonlySet<string> = new Set([
  'models.dev',
  'openrouter',
  'artificial-analysis',
  'livebench',
  'lmarena',
  'huggingface-router',
  'huggingface-hub',
]);

const QUALITY_SOURCES: ReadonlySet<string> = new Set([
  'artificial-analysis',
  'livebench',
  'lmarena',
  'miton-eval',
]);

const QUALITY_DIMENSIONS: ReadonlySet<string> = new Set([
  'code',
  'reasoning',
  'speed',
  'instructionFollowing',
]);

const QUALITY_EVIDENCE_KINDS: ReadonlySet<string> = new Set(['composite', 'component']);
const QUALITY_PUBLISHERS: ReadonlySet<string> = new Set(['benchmark', 'lab', 'provider', 'local']);

const OVERLAY_SOURCES: ReadonlySet<string> = new Set([
  'openrouter',
  'huggingface-router',
  'huggingface-hub',
]);

function parseSource(raw: unknown, ctx: string): CatalogueFactsSource {
  if (!isRecord(raw)) throw new CatalogueFactsValidationError(`${ctx}: must be an object.`);
  const id = requireString(raw, 'id', ctx);
  if (!SOURCE_IDS.has(id)) {
    throw new CatalogueFactsValidationError(`${ctx}: unknown source id "${id}".`);
  }
  return {
    id: id as CatalogueFactsSourceId,
    url: requireString(raw, 'url', ctx),
    fetchedAt: requireString(raw, 'fetchedAt', ctx),
    licence: requireString(raw, 'licence', ctx),
  };
}

function parseProvider(raw: unknown, ctx: string): CatalogueFactsProvider {
  if (!isRecord(raw)) throw new CatalogueFactsValidationError(`${ctx}: must be an object.`);
  return {
    id: requireString(raw, 'id', ctx),
    name: requireString(raw, 'name', ctx),
    env: requireStringArray(raw, 'env', ctx),
    npm: optionalString(raw, 'npm', ctx),
    api: optionalString(raw, 'api', ctx),
    doc: optionalString(raw, 'doc', ctx),
  };
}

function parseOverlay(raw: unknown, ctx: string): CatalogueFactsOverlay {
  if (!isRecord(raw)) throw new CatalogueFactsValidationError(`${ctx}: overlay must be an object.`);
  const source = requireString(raw, 'source', ctx);
  if (!OVERLAY_SOURCES.has(source)) {
    throw new CatalogueFactsValidationError(`${ctx}: unknown overlay source "${source}".`);
  }
  const huggingFaceId = raw.huggingFaceId;
  const licence = raw.licence;
  return {
    source: source as CatalogueFactsOverlaySource,
    observedAt: requireString(raw, 'observedAt', ctx),
    costInput: optionalFiniteNumber(raw, 'costInput', ctx),
    costOutput: optionalFiniteNumber(raw, 'costOutput', ctx),
    contextLimit: optionalFiniteNumber(raw, 'contextLimit', ctx),
    outputLimit: optionalFiniteNumber(raw, 'outputLimit', ctx),
    ...(typeof huggingFaceId === 'string' ? { huggingFaceId } : {}),
    ...(typeof licence === 'string' ? { licence } : {}),
  };
}

function parseQualityObservation(raw: unknown, ctx: string): CatalogueFactsQualityObservation {
  if (!isRecord(raw)) {
    throw new CatalogueFactsValidationError(`${ctx}: quality observation must be an object.`);
  }
  const source = requireString(raw, 'source', ctx);
  const dimension = requireString(raw, 'dimension', ctx);
  const evidenceKind = raw.evidenceKind;
  const publisher = raw.publisher;
  const sampleSize = raw.sampleSize;
  if (!QUALITY_SOURCES.has(source)) {
    throw new CatalogueFactsValidationError(`${ctx}: unknown quality source "${source}".`);
  }
  if (!QUALITY_DIMENSIONS.has(dimension)) {
    throw new CatalogueFactsValidationError(`${ctx}: unknown quality dimension "${dimension}".`);
  }
  if (
    evidenceKind !== undefined &&
    (typeof evidenceKind !== 'string' || !QUALITY_EVIDENCE_KINDS.has(evidenceKind))
  ) {
    throw new CatalogueFactsValidationError(`${ctx}: invalid quality evidence kind.`);
  }
  if (
    publisher !== undefined &&
    (typeof publisher !== 'string' || !QUALITY_PUBLISHERS.has(publisher))
  ) {
    throw new CatalogueFactsValidationError(`${ctx}: invalid quality publisher.`);
  }
  if (
    sampleSize !== null &&
    (typeof sampleSize !== 'number' || !Number.isFinite(sampleSize) || sampleSize < 0)
  ) {
    throw new CatalogueFactsValidationError(`${ctx}: sampleSize must be null or non-negative.`);
  }
  const sourcePriority = optionalFiniteNumber(raw, 'sourcePriority', ctx);
  const benchmarkWeight = optionalFiniteNumber(raw, 'benchmarkWeight', ctx);
  if (sourcePriority !== null && sourcePriority < 0) {
    throw new CatalogueFactsValidationError(`${ctx}: sourcePriority must be non-negative.`);
  }
  if (benchmarkWeight !== null && benchmarkWeight < 0) {
    throw new CatalogueFactsValidationError(`${ctx}: benchmarkWeight must be non-negative.`);
  }
  return {
    source: source as CatalogueFactsQualitySource,
    sourceLabel: requireString(raw, 'sourceLabel', ctx),
    sourceUrl: requireString(raw, 'sourceUrl', ctx),
    methodologyUrl: requireString(raw, 'methodologyUrl', ctx),
    retrievedAt: requireString(raw, 'retrievedAt', ctx),
    sourceModel: requireString(raw, 'sourceModel', ctx),
    metric: requireString(raw, 'metric', ctx),
    dimension: dimension as CatalogueFactsQualityDimension,
    rawScore: requireFiniteNumber(raw, 'rawScore', ctx),
    rawScale: requireString(raw, 'rawScale', ctx),
    normalisedScore: requireFiniteNumber(raw, 'normalisedScore', ctx),
    sampleSize: sampleSize === null ? null : (sampleSize as number),
    ...(evidenceKind === undefined
      ? {}
      : { evidenceKind: evidenceKind as CatalogueFactsQualityEvidenceKind }),
    ...(publisher === undefined ? {} : { publisher: publisher as CatalogueFactsQualityPublisher }),
    ...(typeof raw.benchmarkId === 'string' ? { benchmarkId: raw.benchmarkId } : {}),
    ...(benchmarkWeight === null ? {} : { benchmarkWeight }),
    ...(typeof raw.indexVersion === 'string' ? { indexVersion: raw.indexVersion } : {}),
    ...(sourcePriority === null ? {} : { sourcePriority }),
  };
}

export function parseCatalogueFactsQualityObservations(
  raw: unknown,
): CatalogueFactsQualityObservation[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new CatalogueFactsValidationError('Bundle "qualityObservations" must be an array.');
  }
  return raw.map((entry, index) => parseQualityObservation(entry, `qualityObservations[${index}]`));
}

function parseModalities(raw: unknown, ctx: string): { input: string[]; output: string[] } | null {
  if (raw === null || raw === undefined) return null;
  if (!isRecord(raw))
    throw new CatalogueFactsValidationError(`${ctx}: modalities must be an object.`);
  return {
    input: requireStringArray(raw, 'input', ctx),
    output: requireStringArray(raw, 'output', ctx),
  };
}

function parseModel(raw: unknown, ctx: string): CatalogueFactsModel {
  if (!isRecord(raw)) throw new CatalogueFactsValidationError(`${ctx}: must be an object.`);
  const reasoningOptions = raw.reasoningOptions;
  let parsedOptions: readonly unknown[] | null;
  if (reasoningOptions === null || reasoningOptions === undefined) {
    parsedOptions = null;
  } else if (Array.isArray(reasoningOptions)) {
    parsedOptions = reasoningOptions;
  } else {
    throw new CatalogueFactsValidationError(`${ctx}: "reasoningOptions" must be an array or null.`);
  }
  const overlaysRaw = raw.overlays;
  const overlays =
    overlaysRaw === undefined
      ? undefined
      : Array.isArray(overlaysRaw)
        ? overlaysRaw.map((entry, i) => parseOverlay(entry, `${ctx}.overlays[${i}]`))
        : (() => {
            throw new CatalogueFactsValidationError(`${ctx}: "overlays" must be an array.`);
          })();
  const modalities = parseModalities(raw.modalities, `${ctx}.modalities`);
  const canonicalModelId = optionalString(raw, 'canonicalModelId', ctx);
  return {
    id: requireString(raw, 'id', ctx),
    providerId: requireString(raw, 'providerId', ctx),
    name: requireString(raw, 'name', ctx),
    family: optionalString(raw, 'family', ctx),
    ...(canonicalModelId === '' ? {} : { canonicalModelId }),
    attachment: requireBoolean(raw, 'attachment', ctx),
    reasoning: requireBoolean(raw, 'reasoning', ctx),
    reasoningOptions: parsedOptions,
    toolCall: requireBoolean(raw, 'toolCall', ctx),
    structuredOutput: requireBoolean(raw, 'structuredOutput', ctx),
    temperature: requireBoolean(raw, 'temperature', ctx),
    openWeights: requireBoolean(raw, 'openWeights', ctx),
    modalities,
    contextLimit: requireFiniteNumber(raw, 'contextLimit', ctx),
    outputLimit: requireFiniteNumber(raw, 'outputLimit', ctx),
    costInput: optionalFiniteNumber(raw, 'costInput', ctx),
    costOutput: optionalFiniteNumber(raw, 'costOutput', ctx),
    costCacheRead: optionalFiniteNumber(raw, 'costCacheRead', ctx),
    costCacheWrite: optionalFiniteNumber(raw, 'costCacheWrite', ctx),
    releaseDate: optionalString(raw, 'releaseDate', ctx),
    lastUpdated: optionalString(raw, 'lastUpdated', ctx),
    knowledge: optionalString(raw, 'knowledge', ctx),
    status: optionalString(raw, 'status', ctx),
    licence: optionalString(raw, 'licence', ctx),
    ...(overlays === undefined ? {} : { overlays }),
  };
}

function parseSignature(raw: unknown): CatalogueFactsSignature {
  if (!isRecord(raw))
    throw new CatalogueFactsValidationError('Bundle signature must be an object.');
  const algorithm = requireString(raw, 'algorithm', 'signature');
  if (algorithm !== 'ed25519') {
    throw new CatalogueFactsValidationError(`Unsupported signature algorithm "${algorithm}".`);
  }
  return {
    algorithm: 'ed25519',
    publicKeyId: requireString(raw, 'publicKeyId', 'signature'),
    signature: requireString(raw, 'signature', 'signature'),
  };
}

export function parseCatalogueFactsBundle(raw: unknown): CatalogueFactsBundle {
  if (!isRecord(raw))
    throw new CatalogueFactsValidationError('Catalogue facts bundle must be an object.');
  if (raw.schemaVersion !== CATALOGUE_FACTS_SCHEMA_VERSION) {
    throw new CatalogueFactsValidationError(
      `Unsupported schema version "${String(raw.schemaVersion)}".`,
    );
  }
  const generatedAt = requireString(raw, 'generatedAt', 'bundle');
  if (Number.isNaN(new Date(generatedAt).getTime())) {
    throw new CatalogueFactsValidationError('Bundle "generatedAt" is not a valid ISO 8601 date.');
  }
  const sourcesRaw = raw.sources;
  const providersRaw = raw.providers;
  const modelsRaw = raw.models;
  if (!Array.isArray(sourcesRaw)) {
    throw new CatalogueFactsValidationError('Bundle "sources" must be an array.');
  }
  if (!Array.isArray(providersRaw)) {
    throw new CatalogueFactsValidationError('Bundle "providers" must be an array.');
  }
  if (!Array.isArray(modelsRaw)) {
    throw new CatalogueFactsValidationError('Bundle "models" must be an array.');
  }
  return {
    schemaVersion: CATALOGUE_FACTS_SCHEMA_VERSION,
    generatedAt,
    sources: sourcesRaw.map((entry, i) => parseSource(entry, `sources[${i}]`)),
    providers: providersRaw.map((entry, i) => parseProvider(entry, `providers[${i}]`)),
    models: modelsRaw.map((entry, i) => parseModel(entry, `models[${i}]`)),
    ...(raw.qualityObservations === undefined
      ? {}
      : { qualityObservations: parseCatalogueFactsQualityObservations(raw.qualityObservations) }),
    signature: parseSignature(raw.signature),
  };
}

function canonicalQualityObservation(
  observation: CatalogueFactsQualityObservation,
): CatalogueFactsQualityObservation {
  return {
    source: observation.source,
    sourceLabel: observation.sourceLabel,
    sourceUrl: observation.sourceUrl,
    methodologyUrl: observation.methodologyUrl,
    retrievedAt: observation.retrievedAt,
    sourceModel: observation.sourceModel,
    metric: observation.metric,
    dimension: observation.dimension,
    rawScore: observation.rawScore,
    rawScale: observation.rawScale,
    normalisedScore: observation.normalisedScore,
    sampleSize: observation.sampleSize,
    ...(observation.evidenceKind === undefined ? {} : { evidenceKind: observation.evidenceKind }),
    ...(observation.publisher === undefined ? {} : { publisher: observation.publisher }),
    ...(observation.benchmarkId === undefined ? {} : { benchmarkId: observation.benchmarkId }),
    ...(observation.benchmarkWeight === undefined
      ? {}
      : { benchmarkWeight: observation.benchmarkWeight }),
    ...(observation.indexVersion === undefined ? {} : { indexVersion: observation.indexVersion }),
    ...(observation.sourcePriority === undefined
      ? {}
      : { sourcePriority: observation.sourcePriority }),
  };
}

function canonicalModel(model: CatalogueFactsModel): Record<string, unknown> {
  const body: Record<string, unknown> = {
    id: model.id,
    providerId: model.providerId,
    name: model.name,
    family: model.family,
    attachment: model.attachment,
    reasoning: model.reasoning,
    reasoningOptions: model.reasoningOptions,
    toolCall: model.toolCall,
    structuredOutput: model.structuredOutput,
    temperature: model.temperature,
    openWeights: model.openWeights,
    modalities: model.modalities,
    contextLimit: model.contextLimit,
    outputLimit: model.outputLimit,
    costInput: model.costInput,
    costOutput: model.costOutput,
    costCacheRead: model.costCacheRead,
    costCacheWrite: model.costCacheWrite,
    releaseDate: model.releaseDate,
    lastUpdated: model.lastUpdated,
    knowledge: model.knowledge,
    status: model.status,
    licence: model.licence,
  };
  if (model.canonicalModelId !== undefined) body.canonicalModelId = model.canonicalModelId;
  if (model.overlays !== undefined) body.overlays = model.overlays;
  return body;
}

export function canonicalFactsPayload(payload: CatalogueFactsPayload): CatalogueFactsPayload {
  return {
    schemaVersion: CATALOGUE_FACTS_SCHEMA_VERSION,
    generatedAt: payload.generatedAt,
    sources: payload.sources.map((source) => ({
      id: source.id,
      url: source.url,
      fetchedAt: source.fetchedAt,
      licence: source.licence,
    })),
    providers: [...payload.providers]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((provider) => ({
        id: provider.id,
        name: provider.name,
        env: [...provider.env],
        npm: provider.npm,
        api: provider.api,
        doc: provider.doc,
      })),
    models: [...payload.models]
      .sort((left, right) => {
        const byProvider = left.providerId.localeCompare(right.providerId);
        return byProvider !== 0 ? byProvider : left.id.localeCompare(right.id);
      })
      .map((model) => {
        const canonical = canonicalModel(model);
        return canonical as unknown as CatalogueFactsModel;
      }),
    ...(payload.qualityObservations === undefined
      ? {}
      : {
          qualityObservations: [...payload.qualityObservations]
            .map(canonicalQualityObservation)
            .sort(
              (left, right) =>
                left.source.localeCompare(right.source) ||
                left.dimension.localeCompare(right.dimension) ||
                left.sourceModel.localeCompare(right.sourceModel) ||
                left.metric.localeCompare(right.metric),
            ),
        }),
  };
}

export function canonicalFactsBytes(payload: CatalogueFactsPayload): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(JSON.stringify(canonicalFactsPayload(payload)));
  const copy = new Uint8Array(encoded.byteLength);
  copy.set(encoded);
  return copy;
}

function bytesFromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const copy = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) copy[i] = binary.charCodeAt(i);
  return copy;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function importPublicKey(publicKeyId: string): Promise<CryptoKey> {
  const spki = CATALOGUE_FACTS_PUBLIC_KEYS[publicKeyId];
  if (spki === undefined) {
    throw new CatalogueFactsValidationError(`Unknown catalogue facts public key "${publicKeyId}".`);
  }
  return crypto.subtle.importKey('spki', bytesFromBase64(spki), 'Ed25519', false, ['verify']);
}

export async function importFactsPrivateKey(pkcs8Base64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('pkcs8', bytesFromBase64(pkcs8Base64), 'Ed25519', false, ['sign']);
}

export async function signCatalogueFactsBundle(
  payload: CatalogueFactsPayload,
  privateKey: CryptoKey,
  publicKeyId: string = CATALOGUE_FACTS_PUBLIC_KEY_ID,
): Promise<CatalogueFactsBundle> {
  const canonical = canonicalFactsPayload(payload);
  const signature = await crypto.subtle.sign('Ed25519', privateKey, canonicalFactsBytes(canonical));
  return {
    ...canonical,
    signature: {
      algorithm: 'ed25519',
      publicKeyId,
      signature: bytesToBase64(new Uint8Array(signature)),
    },
  };
}

export async function verifyCatalogueFactsSignature(
  bundle: CatalogueFactsBundle,
): Promise<boolean> {
  try {
    const key = await importPublicKey(bundle.signature.publicKeyId);
    return await crypto.subtle.verify(
      'Ed25519',
      key,
      bytesFromBase64(bundle.signature.signature),
      canonicalFactsBytes(bundle),
    );
  } catch {
    return false;
  }
}

export interface CatalogueFactsCache {
  bundle: CatalogueFactsBundle | null;
  lastRefreshAt: string | null;
  signatureValid: boolean;
}

export function createEmptyFactsCache(): CatalogueFactsCache {
  return { bundle: null, lastRefreshAt: null, signatureValid: false };
}

export interface FactsCacheReplaceResult {
  cache: CatalogueFactsCache;
  replaced: boolean;
  reason: string | null;
}

export function replaceFactsCacheIfValid(
  current: CatalogueFactsCache,
  candidate: CatalogueFactsBundle,
  signatureValid: boolean,
  nowMs: number = Date.now(),
): FactsCacheReplaceResult {
  if (!signatureValid) {
    return { cache: current, replaced: false, reason: 'signature-invalid' };
  }
  if (candidate.providers.length === 0 || candidate.models.length === 0) {
    return { cache: current, replaced: false, reason: 'empty-bundle' };
  }
  const generated = new Date(candidate.generatedAt).getTime();
  if (Number.isNaN(generated) || nowMs - generated > CATALOGUE_FACTS_MAX_AGE_MS) {
    return { cache: current, replaced: false, reason: 'bundle-stale' };
  }
  if (current.bundle !== null) {
    const currentGenerated = new Date(current.bundle.generatedAt).getTime();
    if (generated <= currentGenerated) {
      return { cache: current, replaced: false, reason: 'not-newer' };
    }
  }
  return {
    cache: {
      bundle: candidate,
      lastRefreshAt: new Date(nowMs).toISOString(),
      signatureValid: true,
    },
    replaced: true,
    reason: null,
  };
}

const MODELS_DEV_API = 'https://models.dev/api.json';
const MODELS_DEV_LICENCE = 'MIT';

function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function stringish(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function booleanish(value: unknown): boolean {
  return value === true;
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function finiteOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Map a models.dev `api.json` snapshot into the Miton facts payload (Class A).
 * Logo URLs and other marks are dropped. Overlay fields are omitted.
 */
export function mapModelsDevSnapshotToFacts(
  snapshot: unknown,
  generatedAt: string,
  fetchedAt: string = generatedAt,
): CatalogueFactsPayload {
  const record = asRecord(snapshot);
  if (record === null) {
    throw new CatalogueFactsValidationError('models.dev snapshot must be an object.');
  }
  const providers: CatalogueFactsProvider[] = [];
  const models: CatalogueFactsModel[] = [];
  for (const [providerId, rawProvider] of Object.entries(record)) {
    const provider = asRecord(rawProvider);
    if (provider === null) continue;
    const id = stringish(provider.id) || providerId;
    const envRaw = provider.env;
    const env = Array.isArray(envRaw)
      ? envRaw.filter((entry): entry is string => typeof entry === 'string')
      : [];
    providers.push({
      id,
      name: stringish(provider.name) || id,
      env,
      npm: stringish(provider.npm),
      api: stringish(provider.api),
      doc: stringish(provider.doc),
    });
    const modelsRecord = asRecord(provider.models);
    if (modelsRecord === null) continue;
    for (const [modelId, rawModel] of Object.entries(modelsRecord)) {
      const model = asRecord(rawModel);
      if (model === null) continue;
      const cost = asRecord(model.cost);
      const limit = asRecord(model.limit);
      const modalities = asRecord(model.modalities);
      const input = Array.isArray(modalities?.input)
        ? modalities.input.filter((entry): entry is string => typeof entry === 'string')
        : [];
      const output = Array.isArray(modalities?.output)
        ? modalities.output.filter((entry): entry is string => typeof entry === 'string')
        : [];
      const reasoningOptions = Array.isArray(model.reasoning_options)
        ? model.reasoning_options
        : model.reasoning_options === undefined
          ? null
          : null;
      models.push({
        id: stringish(model.id) || modelId,
        providerId: id,
        name: stringish(model.name) || modelId,
        family: stringish(model.family),
        ...(stringish(model.canonical_model_id) === ''
          ? {}
          : { canonicalModelId: stringish(model.canonical_model_id) }),
        attachment: booleanish(model.attachment),
        reasoning: booleanish(model.reasoning),
        reasoningOptions,
        toolCall: booleanish(model.tool_call),
        structuredOutput: booleanish(model.structured_output),
        temperature: booleanish(model.temperature),
        openWeights: booleanish(model.open_weights),
        modalities: input.length > 0 || output.length > 0 ? { input, output } : null,
        contextLimit: finiteOrZero(limit?.context),
        outputLimit: finiteOrZero(limit?.output),
        costInput: finiteOrNull(cost?.input),
        costOutput: finiteOrNull(cost?.output),
        costCacheRead: finiteOrNull(cost?.cache_read),
        costCacheWrite: finiteOrNull(cost?.cache_write),
        releaseDate: stringish(model.release_date),
        lastUpdated: stringish(model.last_updated),
        knowledge: stringish(model.knowledge),
        status: stringish(model.status),
        licence: stringish(model.license) || stringish(model.licence),
      });
    }
  }
  return canonicalFactsPayload({
    schemaVersion: CATALOGUE_FACTS_SCHEMA_VERSION,
    generatedAt,
    sources: [
      {
        id: 'models.dev',
        url: MODELS_DEV_API,
        fetchedAt,
        licence: MODELS_DEV_LICENCE,
      },
    ],
    providers,
    models,
  });
}

/** Reconstruct a models.dev-shaped provider map for CLI consumers. */
export function factsBundleToModelsDevCatalogue(bundle: CatalogueFactsPayload): Record<
  string,
  {
    id: string;
    name: string;
    api?: string;
    doc?: string;
    env?: readonly string[];
    npm?: string;
    models: Record<
      string,
      {
        id: string;
        name: string;
        family?: string;
        reasoning?: boolean;
        reasoning_options?: readonly unknown[];
        tool_call?: boolean;
        structured_output?: boolean;
        temperature?: boolean;
        attachment?: boolean;
        open_weights?: boolean;
        modalities?: { input?: readonly string[]; output?: readonly string[] };
        limit?: { context?: number; output?: number };
        cost?: {
          input?: number;
          output?: number;
          cache_read?: number | null;
          cache_write?: number | null;
        };
        release_date?: string;
        last_updated?: string;
        knowledge?: string;
        status?: string;
        license?: string;
      }
    >;
  }
> {
  const catalogue: ReturnType<typeof factsBundleToModelsDevCatalogue> = {};
  for (const provider of bundle.providers) {
    catalogue[provider.id] = {
      id: provider.id,
      name: provider.name,
      ...(provider.api !== '' ? { api: provider.api } : {}),
      ...(provider.doc !== '' ? { doc: provider.doc } : {}),
      ...(provider.env.length > 0 ? { env: provider.env } : {}),
      ...(provider.npm !== '' ? { npm: provider.npm } : {}),
      models: {},
    };
  }
  for (const model of bundle.models) {
    const provider = catalogue[model.providerId];
    if (provider === undefined) continue;
    provider.models[model.id] = {
      id: model.id,
      name: model.name,
      ...(model.family !== '' ? { family: model.family } : {}),
      ...(model.reasoning ? { reasoning: true } : {}),
      ...(model.reasoningOptions === null ? {} : { reasoning_options: model.reasoningOptions }),
      ...(model.toolCall ? { tool_call: true } : {}),
      ...(model.structuredOutput ? { structured_output: true } : {}),
      ...(model.temperature ? { temperature: true } : {}),
      ...(model.attachment ? { attachment: true } : {}),
      ...(model.openWeights ? { open_weights: true } : {}),
      ...(model.modalities === null
        ? {}
        : {
            modalities: {
              ...(model.modalities.input.length > 0 ? { input: model.modalities.input } : {}),
              ...(model.modalities.output.length > 0 ? { output: model.modalities.output } : {}),
            },
          }),
      ...(model.contextLimit === 0 && model.outputLimit === 0
        ? {}
        : {
            limit: {
              ...(model.contextLimit > 0 ? { context: model.contextLimit } : {}),
              ...(model.outputLimit > 0 ? { output: model.outputLimit } : {}),
            },
          }),
      ...(model.costInput === null &&
      model.costOutput === null &&
      model.costCacheRead === null &&
      model.costCacheWrite === null
        ? {}
        : {
            cost: {
              ...(model.costInput === null ? {} : { input: model.costInput }),
              ...(model.costOutput === null ? {} : { output: model.costOutput }),
              ...(model.costCacheRead === null ? {} : { cache_read: model.costCacheRead }),
              ...(model.costCacheWrite === null ? {} : { cache_write: model.costCacheWrite }),
            },
          }),
      ...(model.releaseDate !== '' ? { release_date: model.releaseDate } : {}),
      ...(model.lastUpdated !== '' ? { last_updated: model.lastUpdated } : {}),
      ...(model.knowledge !== '' ? { knowledge: model.knowledge } : {}),
      ...(model.status !== '' ? { status: model.status } : {}),
      ...(model.licence !== '' ? { license: model.licence } : {}),
    };
  }
  return catalogue;
}
