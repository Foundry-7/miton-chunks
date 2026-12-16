/**
 * Prompt-based tool calling for local models without native tool support
 * (ADR-0206 / master plan §6.5).
 *
 * When a model cannot honour Ollama/OpenAI `tools` on the wire, Miton:
 * 1. Omits the native `tools` array
 * 2. Appends a structured instruction block to the system prompt
 * 3. Parses fenced `tool_call` JSON from the assistant text into canonical
 *    `tool_use_*` stream chunks
 *
 * Silent — no beginner warning. Native tool_calls always win when present.
 */

import type { ToolDefinition, StreamChunk } from './shared-types';

/** Fenced block language tag the model is instructed to emit. */
export const PROMPT_TOOL_FENCE = 'tool_call';

const FENCE_RE = /```tool_call\s*\n([\s\S]*?)```/gi;

export interface PromptToolCall {
  readonly name: string;
  readonly arguments: Record<string, unknown>;
}

export interface ParsePromptToolsResult {
  /** Assistant text with tool_call fences removed. */
  readonly cleanedText: string;
  readonly calls: readonly PromptToolCall[];
}

/**
 * Build the system-prompt appendix that teaches a non-native-tool model how
 * to invoke Miton tools.
 *
 * Part B3 of the build-loop plan: the full catalogue serialised as JSON
 * fences can cost several thousand tokens — most of an 8k local model's
 * window before the conversation starts. When the rendered appendix exceeds
 * `maxChars` (default 12 000), lower-priority tools degrade to name +
 * first-sentence entries instead of being dropped entirely, so every tool
 * stays callable by name.
 */
export function formatPromptBasedToolInstructions(
  tools: readonly ToolDefinition[],
  opts: { maxChars?: number } = {},
): string {
  if (tools.length === 0) return '';

  const maxChars = opts.maxChars ?? PROMPT_TOOL_APPENDIX_MAX_CHARS;
  const ordered = prioritiseForPromptCatalogue(tools);
  const renderFull = (tool: ToolDefinition): string => {
    const params = JSON.stringify(tool.parameters ?? { type: 'object', properties: {} });
    return `- ${tool.name}: ${tool.description}\n  parameters: ${params}`;
  };
  const renderElided = (tool: ToolDefinition): string =>
    `- ${tool.name}: ${firstSentence(tool.description)}`;

  const lines: string[] = [];
  let used = 0;
  let overflowed = false;
  const header = [
    '## Tool calling (prompt-based)',
    'You can call tools by emitting one or more fenced JSON blocks. Do not narrate the call — emit the fence, then stop and wait for the tool result.',
    'Format (exactly):',
    '```tool_call',
    '{"name":"<tool_name>","arguments":{...}}',
    '```',
    'Available tools:',
  ];
  used = header.join('\n').length;

  const fullEntries: string[] = [];
  const elidedEntries: string[] = [];
  for (const tool of ordered) {
    const entry = renderFull(tool);
    if (!overflowed && used + entry.length <= maxChars) {
      fullEntries.push(entry);
      used += entry.length + 1;
      continue;
    }
    overflowed = true;
    elidedEntries.push(renderElided(tool));
  }

  if (elidedEntries.length > 0) {
    lines.push(...header);
    lines.push(...fullEntries);
    lines.push('', 'Additional tools (same fenced call shape — pass their documented arguments):');
    lines.push(...elidedEntries);
    return lines.join('\n');
  }

  return [...header, ...fullEntries].join('\n');
}

/** Appendix byte budget before non-core tools degrade to one-liners. */
export const PROMPT_TOOL_APPENDIX_MAX_CHARS = 12_000;

/**
 * Core tools whose full schemas must survive truncation first. Unknown
 * names keep their relative order after these — a specialty-heavy turn on
 * a small local model loses `data_analyse`'s schema, never `write`'s.
 */
const PROMPT_TOOL_CATALOGUE_PRIORITY: readonly string[] = [
  'read',
  'read_many',
  'write',
  'edit',
  'apply_patch',
  'bash',
  'glob',
  'grep',
  'search',
  'run_tests',
  'git_status',
  'git_diff',
  'question',
  'todo',
  'plan',
];

function prioritiseForPromptCatalogue(tools: readonly ToolDefinition[]): readonly ToolDefinition[] {
  const rank = new Map<string, number>(
    PROMPT_TOOL_CATALOGUE_PRIORITY.map((name, index) => [name, index]),
  );
  return [...tools].sort((a, b) => {
    const rankA = rank.get(a.name) ?? Number.MAX_SAFE_INTEGER;
    const rankB = rank.get(b.name) ?? Number.MAX_SAFE_INTEGER;
    return rankA - rankB;
  });
}

function firstSentence(description: string): string {
  const match = description.match(/^.*?[.!](?:\s|$)/);
  return (match?.[0] ?? description).trim();
}

/**
 * Extract prompt-based tool calls from assistant text and strip the fences.
 */
export function parsePromptBasedToolCalls(text: string): ParsePromptToolsResult {
  const calls: PromptToolCall[] = [];
  const cleanedText = text.replace(FENCE_RE, (_full, body: string) => {
    const parsed = tryParseToolPayload(body.trim());
    if (parsed !== null) {
      calls.push(parsed);
    }
    return '';
  });

  return {
    cleanedText: cleanedText.replace(/\n{3,}/g, '\n\n').trimEnd(),
    calls,
  };
}

function tryParseToolPayload(body: string): PromptToolCall | null {
  try {
    const raw: unknown = JSON.parse(body);
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
    const record = raw as Record<string, unknown>;
    const name = record.name;
    if (typeof name !== 'string' || name.length === 0) return null;
    const argsRaw = record.arguments ?? record.input ?? {};
    const arguments_ =
      typeof argsRaw === 'object' && argsRaw !== null && !Array.isArray(argsRaw)
        ? (argsRaw as Record<string, unknown>)
        : {};
    return { name, arguments: arguments_ };
  } catch {
    return null;
  }
}

/**
 * Convert parsed prompt tool calls into canonical stream chunks (plus optional
 * cleaned text). Caller supplies monotonically increasing ids.
 */
export function promptCallsToStreamChunks(
  calls: readonly PromptToolCall[],
  nextId: () => string,
  cleanedText?: string,
): StreamChunk[] {
  const chunks: StreamChunk[] = [];
  if (cleanedText !== undefined && cleanedText.length > 0) {
    chunks.push({ type: 'text', delta: cleanedText });
  }
  for (const call of calls) {
    const id = nextId();
    chunks.push({ type: 'tool_use_start', id, name: call.name });
    const args = JSON.stringify(call.arguments);
    chunks.push({ type: 'tool_use_delta', id, inputDelta: args });
    chunks.push({ type: 'tool_use_end', id, input: call.arguments });
  }
  return chunks;
}

/** Model-id heuristics used only when `/api/show` cannot be read. */
const NATIVE_TOOL_NAME_RE =
  /llama3\.[1-9]|llama3\.3|example[/-]model-\d+\.[1-9]|qwen2\.5|qwen3|mistral|mixtral|command-r|firefunction|tool[-_]?use|hermes|example[/-]model-\d+|example[/-]model-\d+|phi4|gemma3|granite/i;

/** Daemon facts are refreshed on this bound so a replaced model cannot live forever in cache. */
export const OLLAMA_SHOW_CACHE_TTL_MS = 30_000;

export function heuristicSupportsNativeTools(modelId: string): boolean {
  return NATIVE_TOOL_NAME_RE.test(modelId);
}

interface OllamaRemoteFields {
  readonly remote_host?: unknown;
  readonly remote_model?: unknown;
}

export interface OllamaRemoteMetadata extends OllamaRemoteFields {
  readonly details?: OllamaRemoteFields;
}

export function ollamaModelIsRemote(modelId: string, metadata: OllamaRemoteMetadata): boolean {
  if (/(?:-|:)cloud$/i.test(modelId)) return true;
  return [metadata, metadata.details].some((entry) =>
    [entry?.remote_host, entry?.remote_model].some(
      (value) => typeof value === 'string' && value.length > 0,
    ),
  );
}

export interface OllamaShowCapabilities extends OllamaRemoteMetadata {
  readonly capabilities?: readonly string[];
  readonly template?: string;
  readonly modelfile?: string;
  readonly model_info?: Readonly<Record<string, unknown>>;
  readonly digest?: string;
  readonly revision?: string;
}

export interface OllamaShowFacts {
  readonly capabilities: readonly string[] | null;
  readonly contextWindow: number | null;
  readonly maxOutput: number | null;
  readonly embeddingDimension: number | null;
  readonly digest: string | null;
  readonly revision: string | null;
  readonly supportsVision: boolean | null;
  readonly supportsThinking: boolean | null;
  readonly supportsTools: boolean | null;
}

/** Decode explicit Ollama daemon facts; absent values remain unknown. */
export function decodeOllamaShowFacts(show: OllamaShowCapabilities): OllamaShowFacts {
  const capabilities = Array.isArray(show.capabilities)
    ? show.capabilities.filter((value): value is string => typeof value === 'string')
    : null;
  const normalisedCapabilities = capabilities?.map((value) => value.toLowerCase()) ?? null;
  const modelInfo = show.model_info ?? {};
  const architecture =
    typeof modelInfo['general.architecture'] === 'string'
      ? modelInfo['general.architecture']
      : undefined;
  return {
    capabilities,
    contextWindow: modelInfoNumber(modelInfo, architecture, [
      'context_length',
      'context_window',
      'max_context_length',
    ]),
    maxOutput: modelInfoNumber(modelInfo, architecture, [
      'output_length',
      'output_limit',
      'max_output',
      'max_output_tokens',
    ]),
    embeddingDimension: modelInfoNumber(modelInfo, architecture, [
      'embedding_length',
      'embedding_dimension',
      'dimensions',
    ]),
    digest: nonEmptyString(show.digest),
    revision: nonEmptyString(show.revision),
    supportsVision: capabilityValue(normalisedCapabilities, 'vision'),
    supportsThinking: capabilityValue(normalisedCapabilities, 'thinking'),
    supportsTools: capabilityValue(normalisedCapabilities, 'tools'),
  };
}

function capabilityValue(capabilities: readonly string[] | null, name: string): boolean | null {
  return capabilities === null ? null : capabilities.includes(name);
}

function modelInfoNumber(
  modelInfo: Readonly<Record<string, unknown>>,
  architecture: string | undefined,
  suffixes: readonly string[],
): number | null {
  for (const suffix of suffixes) {
    if (architecture !== undefined) {
      const exact = positiveInteger(modelInfo[`${architecture}.${suffix}`]);
      if (exact !== null) return exact;
    }
  }
  for (const suffix of suffixes) {
    for (const key of Object.keys(modelInfo).sort()) {
      if (!key.endsWith(`.${suffix}`)) continue;
      const value = positiveInteger(modelInfo[key]);
      if (value !== null) return value;
    }
  }
  return null;
}

function positiveInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Derive native tool support from an Ollama `/api/show` payload.
 * Returns `null` when the payload has no usable signal (caller may fall back
 * to heuristics). A capabilities array is authoritative, including an empty one.
 */
export function nativeToolsFromOllamaShow(show: OllamaShowCapabilities): boolean | null {
  const facts = decodeOllamaShowFacts(show);
  if (facts.capabilities !== null) {
    return facts.supportsTools;
  }
  const blob = `${show.template ?? ''}\n${show.modelfile ?? ''}`;
  if (blob.includes('.Tools') || /\btools\b/i.test(blob)) {
    return true;
  }
  if (blob.trim().length > 0) {
    // Template present but no tools marker → likely text-only.
    return false;
  }
  return null;
}

interface CachedShow {
  readonly show: OllamaShowCapabilities;
  readonly fetchedAt: number;
}

const showCache = new Map<string, CachedShow>();

/** Fetch and cache `/api/show`; network and parse failures return `null`. */
export async function fetchOllamaShow(
  baseUrl: string,
  modelId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<OllamaShowCapabilities | null> {
  const key = cacheKeyForToolProbe(baseUrl, modelId);
  const cached = showCache.get(key);
  if (cached !== undefined && Date.now() - cached.fetchedAt < OLLAMA_SHOW_CACHE_TTL_MS) {
    return cached.show;
  }
  try {
    const response = await fetchImpl(`${normaliseOllamaBaseUrl(baseUrl)}/api/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: modelId }),
      redirect: 'error',
      signal,
    });
    if (!response.ok) return null;
    const show = (await response.json()) as OllamaShowCapabilities;
    showCache.set(key, { show, fetchedAt: Date.now() });
    return show;
  } catch {
    return null;
  }
}

/** Return the still-fresh cached `/api/show` payload, if one exists. */
export function getCachedOllamaShow(
  baseUrl: string,
  modelId: string,
): OllamaShowCapabilities | undefined {
  const key = cacheKeyForToolProbe(baseUrl, modelId);
  const cached = showCache.get(key);
  if (cached === undefined || Date.now() - cached.fetchedAt >= OLLAMA_SHOW_CACHE_TTL_MS) {
    showCache.delete(key);
    return undefined;
  }
  return cached.show;
}

/**
 * Probe a single Ollama model for native tool support via `/api/show`.
 * Network/parse failures return the heuristic for `modelId` and stay unverified.
 */
export async function probeOllamaNativeTools(
  baseUrl: string,
  modelId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<boolean> {
  const key = cacheKeyForToolProbe(baseUrl, modelId);
  const show = await fetchOllamaShow(baseUrl, modelId, fetchImpl, signal);
  const fromShow = show === null ? null : nativeToolsFromOllamaShow(show);
  const verified = fromShow !== null;
  toolSupportVerifiedCache.set(key, { verified, fetchedAt: Date.now() });
  toolSupportCache.set(key, {
    supported: fromShow ?? heuristicSupportsNativeTools(modelId),
    fetchedAt: Date.now(),
  });
  return fromShow ?? heuristicSupportsNativeTools(modelId);
}

interface CachedToolSupport {
  readonly supported: boolean;
  readonly fetchedAt: number;
}

/** In-memory probe cache keyed by normalised `baseUrl::modelId`. */
const toolSupportCache = new Map<string, CachedToolSupport>();
/** Whether the cached answer came from a live `/api/show` payload rather than a name heuristic. */
const toolSupportVerifiedCache = new Map<string, { verified: boolean; fetchedAt: number }>();

export function normaliseOllamaBaseUrl(baseUrl: string): string {
  const parsed = new URL(baseUrl.trim());
  parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  return parsed.toString().replace(/\/$/, '');
}

export function cacheKeyForToolProbe(baseUrl: string, modelId: string): string {
  return `${normaliseOllamaBaseUrl(baseUrl)}::${modelId}`;
}

export function getCachedToolSupport(baseUrl: string, modelId: string): boolean | undefined {
  const key = cacheKeyForToolProbe(baseUrl, modelId);
  const cached = toolSupportCache.get(key);
  if (cached === undefined) return undefined;
  if (Date.now() - cached.fetchedAt >= OLLAMA_SHOW_CACHE_TTL_MS) {
    toolSupportCache.delete(key);
    toolSupportVerifiedCache.delete(key);
    return undefined;
  }
  return cached.supported;
}

export function setCachedToolSupport(baseUrl: string, modelId: string, supported: boolean): void {
  const key = cacheKeyForToolProbe(baseUrl, modelId);
  toolSupportCache.set(key, {
    supported,
    fetchedAt: Date.now(),
  });
  toolSupportVerifiedCache.delete(key);
}

/**
 * True when the cached tool-support answer for this model came from a live
 * `/api/show` probe. Undefined when only the heuristic was used.
 */
export function getToolSupportVerification(baseUrl: string, modelId: string): boolean | undefined {
  const key = cacheKeyForToolProbe(baseUrl, modelId);
  const cached = toolSupportVerifiedCache.get(key);
  if (cached === undefined || Date.now() - cached.fetchedAt >= OLLAMA_SHOW_CACHE_TTL_MS) {
    toolSupportVerifiedCache.delete(key);
    return undefined;
  }
  return cached.verified;
}

export function clearToolSupportCache(): void {
  showCache.clear();
  toolSupportCache.clear();
  toolSupportVerifiedCache.clear();
}

/**
 * Resolve whether to use native tools for this model. Uses cache → probe →
 * heuristic. Safe to call from `buildRequest` (async probe must be pre-warmed
 * via `ensureOllamaToolSupport` for first-turn accuracy).
 */
export function resolveNativeToolSupport(baseUrl: string, modelId: string): boolean {
  const cached = getCachedToolSupport(baseUrl, modelId);
  if (cached !== undefined) return cached;
  return heuristicSupportsNativeTools(modelId);
}

/**
 * Ensure the probe cache is warm for `modelId`. Concurrent-safe via cache
 * write-after-await (duplicate probes are acceptable).
 */
export async function ensureOllamaToolSupport(
  baseUrl: string,
  modelId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<boolean> {
  const cached = getCachedToolSupport(baseUrl, modelId);
  if (cached !== undefined) return cached;
  return probeOllamaNativeTools(baseUrl, modelId, fetchImpl, signal);
}
