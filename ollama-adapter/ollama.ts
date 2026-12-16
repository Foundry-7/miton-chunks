import type {
  StreamParams,
  StreamChunk,
  ProviderInfo,
  Message,
  ToolDefinition,
  ProviderModel,
} from './shared-types';
import { BaseProvider, type FetchConfig } from './base';
import { parseNDJSON } from './utils';
import { emitOllamaKnobs, validateKnobs } from './knobs';
import {
  decodeOllamaShowFacts,
  ensureOllamaToolSupport,
  fetchOllamaShow,
  formatPromptBasedToolInstructions,
  nativeToolsFromOllamaShow,
  normaliseOllamaBaseUrl,
  ollamaModelIsRemote,
  type OllamaRemoteMetadata,
  parsePromptBasedToolCalls,
  probeOllamaNativeTools,
  promptCallsToStreamChunks,
  resolveNativeToolSupport,
  setCachedToolSupport,
  heuristicSupportsNativeTools,
} from './promptTools';

const DEFAULT_BASE_URL = 'http://localhost:11434';

// ── helpers ─────────────────────────────────────────────────────────────────

export function toOllamaMessages(messages: Message[]): OllamaMessage[] {
  const out: OllamaMessage[] = [];

  for (const msg of messages) {
    if (msg.role === 'system') continue;

    if (msg.role === 'tool') {
      const toolMsg: OllamaMessage = { role: 'tool', content: msg.content };
      // Ollama's message schema supports an `images` field (raw base64, no
      // data: URI prefix) directly on any message — including tool-role
      // ones. Whether the currently-loaded local model actually attends to
      // it depends on that model being vision-capable (e.g. llava); Ollama
      // silently ignores the field for text-only models rather than
      // erroring, so it's safe to always attach when present.
      if (msg.images && msg.images.length > 0) {
        toolMsg.images = msg.images.map((img) => img.data);
      }
      out.push(toolMsg);
      continue;
    }

    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      out.push({
        role: 'assistant',
        content: msg.content || '',
        tool_calls: msg.toolCalls.map((tc) => ({
          function: { name: tc.name, arguments: tc.input },
        })),
      });
      continue;
    }

    out.push({
      role: msg.role,
      content: msg.content,
    });
  }

  return out;
}

function toOllamaTools(tools: ToolDefinition[]): OllamaTool[] {
  return [...tools]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: { type: 'object', ...t.parameters },
      },
    }));
}

function estimateOllamaInputTokens(body: Record<string, unknown>): number {
  let asciiCharacters = 0;
  let nonAsciiCharacters = 0;
  let imageCount = 0;
  const addText = (value: string): void => {
    for (const character of value) {
      const codePoint = character.codePointAt(0);
      if (codePoint !== undefined && codePoint <= 0x7f) asciiCharacters += 1;
      else nonAsciiCharacters += 1;
    }
  };

  const messages = body.messages;
  if (Array.isArray(messages)) {
    for (const message of messages) {
      if (typeof message !== 'object' || message === null || Array.isArray(message)) continue;
      for (const [key, value] of Object.entries(message)) {
        if (key === 'images' && Array.isArray(value)) {
          imageCount += value.length;
        } else if (typeof value === 'string') {
          addText(value);
        } else if (value !== undefined && value !== null) {
          addText(JSON.stringify(value) ?? '');
        }
      }
    }
  }
  if (body.tools !== undefined) addText(JSON.stringify(body.tools) ?? '');

  // Two ASCII characters per token is deliberately conservative for prose
  // and JSON. Non-ASCII code points count as one token each. Image payloads
  // are base64 and excluded from the text estimate; reserve a visual-token
  // budget per image instead.
  return (
    Math.ceil(asciiCharacters / 2) +
    nonAsciiCharacters +
    (Array.isArray(messages) ? messages.length * 8 : 0) +
    imageCount * 1_024 +
    512
  );
}

function mapFinishReason(
  raw: string | undefined | null,
): 'end_turn' | 'max_tokens' | 'tool_use' | 'stop_sequence' | 'moderation' | 'aborted' | 'error' {
  switch (raw) {
    case 'stop':
      return 'end_turn';
    case 'length':
      return 'max_tokens';
    case 'load':
      return 'error';
    default:
      return 'end_turn';
  }
}

// ── types (Ollama wire format) ───────────────────────────────────────────────

interface OllamaMessage {
  role: string;
  content: string;
  tool_calls?: {
    function: { name: string; arguments: Record<string, unknown> };
  }[];
  /** Raw base64 image data (no `data:` URI prefix), per Ollama's wire schema. */
  images?: string[];
}

interface OllamaTool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

interface OllamaTagsResponse {
  models?: (OllamaRemoteMetadata & {
    name?: string;
    model?: string;
    modified_at?: string;
    size?: number;
    details?: {
      format?: string;
      family?: string;
      context_length?: number;
      parameter_size?: string;
      quantization_level?: string;
    };
  })[];
}

interface OllamaSSEEvent {
  error?: string;
  model?: string;
  created_at?: string;
  message?: {
    role?: string;
    content?: string;
    tool_calls?: {
      function: { name: string; arguments: Record<string, unknown> };
    }[];
  };
  done: boolean;
  done_reason?: string;
  total_duration?: number;
  load_duration?: number;
  prompt_eval_count?: number;
  prompt_eval_duration?: number;
  eval_count?: number;
  eval_duration?: number;
}

// ── auto-discovery ──────────────────────────────────────────────────────────

/** Daemon identity facts retained alongside the shared provider-model shape. */
export interface OllamaDiscoveredModel extends ProviderModel {
  readonly digest?: string;
  readonly revision?: string;
  readonly embeddingDimension?: number;
  readonly contextWindowKnown: boolean;
  readonly maxOutputKnown: boolean;
  readonly onDevice: boolean;
}

/**
 * Fetch the list of installed models from the configured Ollama daemon.
 * Best-effort: returns `null` if the server is unreachable.
 *
 * Tool support is probed per model via `/api/show` (ADR-0206). Models without
 * native tools still advertise `supportsTools: true` because Miton falls back
 * to prompt-based tool formatting — Pathfinder `mustSupportTools` remains
 * satisfiable for local agent work.
 */
export async function listOllamaModels(
  baseUrl: string = DEFAULT_BASE_URL,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  catalogueModels: readonly ProviderModel[] = [],
): Promise<OllamaDiscoveredModel[] | null> {
  const root = normaliseOllamaBaseUrl(baseUrl);
  try {
    const host = new URL(root).hostname;
    const loopback = host === 'localhost' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host);
    const response = await fetchImpl(`${root}/api/tags`, {
      signal,
      redirect: 'error',
    });
    if (!response.ok) return null;
    const data = (await response.json()) as OllamaTagsResponse;
    if (!Array.isArray(data.models)) return null;
    const catalogueById = new Map(catalogueModels.map((model) => [model.id, model]));
    const models = await Promise.all(
      data.models.map(async (m) => {
        const modelId = m?.name ?? m?.model;
        if (typeof modelId !== 'string' || modelId.trim() === '') return null;
        const show = await fetchOllamaShow(root, modelId, fetchImpl, signal);
        const facts = decodeOllamaShowFacts(show ?? {});
        if (
          facts.capabilities !== null &&
          !facts.capabilities.some((value) =>
            ['completion', 'tools', 'vision', 'thinking'].includes(value.toLowerCase()),
          )
        ) {
          return null;
        }
        const nativeTools = show === null ? null : nativeToolsFromOllamaShow(show);
        const resolvedNativeTools = nativeTools ?? heuristicSupportsNativeTools(modelId);
        setCachedToolSupport(root, modelId, resolvedNativeTools);
        if (nativeTools !== null) {
          // probeOllamaNativeTools owns verification timestamps; replay the
          // cached payload through it without another network request.
          await probeOllamaNativeTools(root, modelId, fetchImpl, signal);
        }
        const catalogue = catalogueById.get(modelId);
        const tagsContext = m.details?.context_length;
        const verifiedContext =
          facts.contextWindow ??
          (typeof tagsContext === 'number' && Number.isSafeInteger(tagsContext) && tagsContext > 0
            ? tagsContext
            : null);
        const contextWindow = verifiedContext ?? catalogue?.contextWindow ?? 0;
        const onDevice =
          loopback &&
          typeof m.size === 'number' &&
          m.size > 0 &&
          typeof m.details?.format === 'string' &&
          m.details.format.length > 0 &&
          show !== null &&
          !ollamaModelIsRemote(modelId, m) &&
          !ollamaModelIsRemote(modelId, show);
        return {
          ...(catalogue ?? {}),
          id: modelId,
          displayName: catalogue?.displayName ?? modelId,
          // Zero is the compatibility sentinel for an unknown limit; no
          // numeric limit is manufactured and num_ctx is omitted downstream.
          contextWindow,
          maxOutput: facts.maxOutput ?? catalogue?.maxOutput ?? 0,
          // Prompt-based fallback means every discovered model can participate
          // in the agent loop; native vs prompt is resolved at buildRequest.
          supportsTools: true,
          toolSupportVerified: nativeTools !== null,
          supportsImages: facts.supportsVision ?? catalogue?.supportsImages ?? false,
          supportsThinking: facts.supportsThinking ?? catalogue?.supportsThinking ?? false,
          supportsPromptCache: catalogue?.supportsPromptCache ?? false,
          supportsJsonMode: catalogue?.supportsJsonMode ?? false,
          ...(verifiedContext !== null ? { contextSource: 'official' as const } : {}),
          ...(facts.digest !== null ? { digest: facts.digest } : {}),
          ...(facts.revision !== null ? { revision: facts.revision } : {}),
          ...(facts.embeddingDimension !== null
            ? { embeddingDimension: facts.embeddingDimension }
            : {}),
          contextWindowKnown:
            verifiedContext !== null ||
            (catalogue?.contextWindow !== undefined && catalogue.contextWindow > 0),
          maxOutputKnown:
            facts.maxOutput !== null ||
            (catalogue?.maxOutput !== undefined && catalogue.maxOutput > 0),
          onDevice,
        } satisfies OllamaDiscoveredModel;
      }),
    );
    return models.filter((model) => model !== null);
  } catch {
    return null;
  }
}

// ── provider implementation ─────────────────────────────────────────────────

export interface OllamaProviderOptions {
  baseUrl?: string;
  /** Models to advertise. If omitted, no model is invented. */
  models?: ProviderModel[];
}

class OllamaProvider extends BaseProvider {
  private readonly baseUrl: string;
  private toolIdCounter = 0;
  /** True when this turn uses prompt-based tools instead of native `tools`. */
  private promptToolMode = false;
  /** Accumulated assistant text while in prompt-tool mode (emitted on done). */
  private promptTextBuffer = '';
  /** True when native tool_calls were seen this turn (skip prompt parse). */
  private sawNativeToolCalls = false;

  constructor(info: ProviderInfo, baseUrl: string) {
    // Ollama may be local or remote — no retry needed, longer timeout for large models
    super(info, { maxRetries: 0 }, 300_000);
    this.baseUrl = baseUrl;
  }

  protected formatConnectionError(err: Error): string {
    return `Could not reach Ollama at ${this.baseUrl}. Is it running? (${err.message})`;
  }

  protected readonly prematureStreamEndMessage = 'Ollama stream ended before completion';

  protected parseResponseStream(response: Response, signal: AbortSignal): AsyncGenerator<string> {
    return parseNDJSON(response, signal);
  }

  buildRequest(params: StreamParams): FetchConfig {
    const messages = toOllamaMessages(params.messages);
    const body: Record<string, unknown> = {
      model: params.model,
      messages,
      stream: true,
    };

    const nativeTools = resolveNativeToolSupport(this.baseUrl, params.model);
    const hasTools = params.tools !== undefined && params.tools.length > 0;
    this.promptToolMode = hasTools && !nativeTools;
    this.promptTextBuffer = '';
    this.sawNativeToolCalls = false;

    let system = params.system ?? '';
    if (this.promptToolMode && params.tools) {
      const appendix = formatPromptBasedToolInstructions(params.tools);
      system = system.length > 0 ? `${system}\n\n${appendix}` : appendix;
    }

    if (system.length > 0) {
      body.messages = [{ role: 'system', content: system }, ...messages];
    }
    if (hasTools && nativeTools && params.tools) {
      body.tools = toOllamaTools(params.tools);
    }

    // Phase 5.23 — KV-cache keep_alive when Forge confirmed support.
    const keepAlive = params.providerOptions?.keep_alive;
    if (typeof keepAlive === 'string' && keepAlive.length > 0) {
      body.keep_alive = keepAlive;
    } else if (params.providerOptions?.cache_prompt === true) {
      // llama.cpp-shaped option forwarded via OpenAI-compat locals — ignored
      // by stock Ollama; harmless no-op.
      body.cache_prompt = true;
    }

    if (params.maxTokens !== undefined) {
      body.options = {
        ...((body.options as Record<string, unknown>) ?? {}),
        num_predict: params.maxTokens,
      };
    }
    if (params.temperature !== undefined) {
      body.options = {
        ...((body.options as Record<string, unknown>) ?? {}),
        temperature: params.temperature,
      };
    }
    // Phase 5.7 (ADR-0096): emit the remaining subset (topP / seed) plus
    // any duplicate temperature/maxTokens overrides under `options`. Same
    // last-write-wins pattern as Gemini — per-turn knobs from
    // `StreamParams.knobs` are the user's most recent intent and win over
    // the explicit `temperature` / `maxTokens` fields above.
    emitOllamaKnobs(body, validateKnobs(params.knobs));

    // Ollama's default `num_ctx` can be too small for the request, while
    // sending the model's full advertised maximum can reserve excessive RAM
    // on local hardware. Size the default to this prompt plus output headroom,
    // capped at the model's supported window. A host can pin a specific value.
    const modelRow = this.info.models.find((candidate) => candidate.id === params.model);
    const numCtxOverride = params.providerOptions?.mitonOllamaNumCtx;
    const admittedContextWindow = params.providerOptions?.mitonOllamaContextWindow;
    const contextWindow =
      typeof admittedContextWindow === 'number' &&
      Number.isSafeInteger(admittedContextWindow) &&
      admittedContextWindow > 0
        ? admittedContextWindow
        : modelRow?.contextWindow;
    const outputReserve =
      params.maxTokens ??
      Math.min(modelRow?.maxOutput && modelRow.maxOutput > 0 ? modelRow.maxOutput : 2_048, 4_096);
    const contextIncrement = 4_096;
    const requiredContext = estimateOllamaInputTokens(body) + outputReserve;
    const requestContext = Math.ceil(requiredContext / contextIncrement) * contextIncrement;
    const numCtx =
      typeof numCtxOverride === 'number' && numCtxOverride > 0
        ? numCtxOverride
        : contextWindow && contextWindow > 0
          ? Math.min(contextWindow, requestContext)
          : undefined;
    if (typeof numCtx === 'number' && numCtx > 0) {
      body.options = {
        ...((body.options as Record<string, unknown>) ?? {}),
        num_ctx: numCtx,
      };
    }

    // ADR-0259 — power-user Ollama options (num_gpu, num_parallel, num_batch,
    // kv_cache_type, …) forwarded verbatim under `options`. Shape is the
    // Ollama API's own; Miton does not validate individual keys.
    const advancedOptions = params.providerOptions?.mitonOllamaOptions;
    if (typeof advancedOptions === 'object' && advancedOptions !== null) {
      body.options = {
        ...((body.options as Record<string, unknown>) ?? {}),
        ...(advancedOptions as Record<string, unknown>),
      };
    }

    return {
      url: `${this.baseUrl}/api/chat`,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
    };
  }

  protected resetUsage(): void {
    super.resetUsage();
    this.toolIdCounter = 0;
    this.promptTextBuffer = '';
    this.sawNativeToolCalls = false;
  }

  parseChunks(raw: string): StreamChunk[] {
    let event: OllamaSSEEvent;
    try {
      event = JSON.parse(raw) as OllamaSSEEvent;
    } catch {
      return [];
    }

    if (event === null || typeof event !== 'object') return [];
    if (typeof event.error === 'string') {
      return [
        {
          type: 'error',
          error: { message: event.error || 'Ollama stream failed', retryable: false },
        },
        { type: 'done', stopReason: 'error' },
      ];
    }
    const chunks: StreamChunk[] = [];

    const m = event.message;
    if (m?.content && m.content.length > 0) {
      if (this.promptToolMode) {
        this.promptTextBuffer += m.content;
      } else {
        chunks.push({ type: 'text', delta: m.content });
      }
    }

    if (m?.tool_calls) {
      this.sawNativeToolCalls = true;
      for (const tc of m.tool_calls) {
        const id = `ollama-call-${++this.toolIdCounter}`;
        chunks.push({ type: 'tool_use_start', id, name: tc.function.name });
        const args = JSON.stringify(tc.function.arguments ?? {});
        chunks.push({ type: 'tool_use_delta', id, inputDelta: args });
        chunks.push({ type: 'tool_use_end', id, input: tc.function.arguments ?? {} });
      }
    }

    if (event.done) {
      if (this.promptToolMode && !this.sawNativeToolCalls) {
        const parsed = parsePromptBasedToolCalls(this.promptTextBuffer);
        chunks.push(
          ...promptCallsToStreamChunks(
            parsed.calls,
            () => `ollama-prompt-${++this.toolIdCounter}`,
            parsed.cleanedText,
          ),
        );
        if (event.prompt_eval_count) this.usage.inputTokens = event.prompt_eval_count;
        if (event.eval_count) this.usage.outputTokens = event.eval_count;
        chunks.push({ type: 'usage', usage: { ...this.usage } });
        chunks.push({
          type: 'done',
          stopReason: parsed.calls.length > 0 ? 'tool_use' : mapFinishReason(event.done_reason),
        });
        this.promptTextBuffer = '';
        return chunks;
      }

      if (this.promptToolMode && this.promptTextBuffer.length > 0) {
        chunks.push({ type: 'text', delta: this.promptTextBuffer });
        this.promptTextBuffer = '';
      }

      if (event.prompt_eval_count) this.usage.inputTokens = event.prompt_eval_count;
      if (event.eval_count) this.usage.outputTokens = event.eval_count;
      chunks.push({ type: 'usage', usage: { ...this.usage } });
      chunks.push({
        type: 'done',
        stopReason: this.sawNativeToolCalls ? 'tool_use' : mapFinishReason(event.done_reason),
      });
    }

    return chunks;
  }
}

// ── factory ─────────────────────────────────────────────────────────────────

export function createOllamaProvider(options: OllamaProviderOptions = {}): OllamaProvider {
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  // Ollama models are daemon state, not a product-owned list. A caller that
  // has queried `/api/tags` (or the catalogue) supplies the rows explicitly;
  // an empty list prevents a stale model from becoming the default.
  const models = options.models ?? [];

  const info: ProviderInfo = {
    id: 'ollama',
    name: 'Ollama (local)',
    providerType: 'openai',
    models,
    requiresCredentials: false,
  };

  // Warm native-tool probe cache in the background (ADR-0206). Failures fall
  // back to name heuristics inside ensureOllamaToolSupport.
  void Promise.all(
    models.map((m) => ensureOllamaToolSupport(baseUrl, m.id).catch(() => undefined)),
  );

  return new OllamaProvider(info, baseUrl);
}
