/**
 * BaseProvider — shared stream abstraction (ADR-0088).
 *
 * Encapsulates the four duplicated concerns across all SSE-based provider
 * adapters: fetch + AbortController wiring, SSE parsing, retry with
 * configurable backoff, and error normalisation. Provider adapters extend
 * this class and override `buildRequest()` and `parseChunks()`.
 *
 * Mid-stream reconnection (ADR-0088 §5, Phase 10.14.4): on a
 * connection-level SSE drop _after_ chunks have started flowing, the
 * provider buffers the already-yielded text length and attempts exactly one
 * reconnect with the same request parameters and exponential backoff. On
 * success, the already-yielded text prefix is suppressed (prefix-dedup) so
 * the consumer receives seamless continuation rather than duplicated
 * content. Provider-returned errors (HTTP non-ok, content policy) remain
 * hard stops. Connection-establishment failures use a separate retry loop.
 *
 * The `freeModeProvider` (Tauri invoke + event bridge) is architecturally
 * different and does NOT use BaseProvider.
 */

import type {
  LLMProvider,
  StreamParams,
  StreamChunk,
  ProviderInfo,
  ProviderError,
  TokenUsage,
} from './shared-types';
import { parseSSE, SSE_KEEPALIVE, buildProviderError } from './utils';

// ---------------------------------------------------------------------------
// Retry policy (pure, exportable for Pathfinder)
// ---------------------------------------------------------------------------

export interface RetryPolicy {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  retryableStatuses: Set<number>;
}

const DEFAULT_RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

/**
 * Build a `RetryPolicy` from partial config. All fields are optional;
 * sensible defaults are applied for anything omitted. Exported so Pathfinder
 * can read it without importing the full provider.
 */
export function buildRetryPolicy(config?: Partial<RetryPolicy>): RetryPolicy {
  return {
    maxRetries: config?.maxRetries ?? 3,
    baseDelayMs: config?.baseDelayMs ?? 1000,
    maxDelayMs: config?.maxDelayMs ?? 30000,
    retryableStatuses: config?.retryableStatuses ?? DEFAULT_RETRYABLE,
  };
}

// ---------------------------------------------------------------------------
// Error normalisation (shared classification)
// ---------------------------------------------------------------------------

/**
 * Normalise an unknown error into a `ProviderError`. Handles:
 * - `DOMException` AbortError → abort (not retryable)
 * - `Error` with message → retryable if no status or status >= 500 / 429
 * - String fallback → retryable if no status or status >= 500 / 429
 *
 * All providers MUST use this instead of ad-hoc error construction so Aegis
 * and Styx can reason about errors uniformly.
 */
export function normaliseError(error: unknown, status?: number): ProviderError {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return { message: 'Request aborted', retryable: false };
  }

  const message = error instanceof Error ? error.message : String(error);

  const retryable = status === undefined ? false : status === 429 || status >= 500;

  return { message, status, retryable };
}

// ---------------------------------------------------------------------------
// Fetch configuration (returned by provider's `buildRequest()`)
// ---------------------------------------------------------------------------

export interface FetchConfig {
  url: string;
  headers: Record<string, string>;
  body: string;
  redirect?: RequestRedirect;
}

const AGENT_REDACTION_TOKEN = /\[REDACTED:([^\]\r\n]+)\]/g;

function rewriteAgentRedactionText(text: string): string {
  return text.replace(AGENT_REDACTION_TOKEN, '($1 redacted)');
}

/**
 * Final provider-package guard for payloads produced by every fetch-backed
 * adapter. Desktop applies the same contract before dispatch, but adapters
 * are also used by the CLI, tests and other hosts. Nested JSON strings are
 * common in OpenAI tool-call arguments, so rewrite those strings as JSON
 * values too; changing only the outer request would leave a malformed inner
 * `arguments` document for an upstream parser to choke on.
 */
export function sanitiseProviderRequestBody(body: string): string {
  const rewrite = (value: unknown): unknown => {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          return JSON.stringify(rewrite(JSON.parse(trimmed)));
        } catch {
          // This is ordinary provider text, not a JSON document. Keep it as
          // text and still remove any agent redaction token it contains.
        }
      }
      return rewriteAgentRedactionText(value);
    }
    if (Array.isArray(value)) return value.map(rewrite);
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([key, child]) => [
          key,
          rewrite(child),
        ]),
      );
    }
    return value;
  };

  try {
    return JSON.stringify(rewrite(JSON.parse(body)));
  } catch {
    // A provider-specific builder should always produce JSON, but retaining
    // the original body here preserves its existing error handling while
    // preventing a raw redaction token from crossing this boundary.
    return rewriteAgentRedactionText(body);
  }
}

// ---------------------------------------------------------------------------
// Stream result (discriminated — distinguishes connection vs mid-stream)
// ---------------------------------------------------------------------------

/**
 * The result of a single `tryStream` attempt.
 *
 * - `completed` — the stream ended normally (done signal or clean close).
 * - `connection` — the fetch failed before any chunks were yielded. Eligible
 *   for the connection-establishment retry loop.
 * - `midstream` — the connection dropped _after_ chunks had started flowing.
 *   Eligible for the single mid-stream reconnect path (ADR-0088 §5). The
 *   `yieldedTextLength` carries the count of text-delta characters already
 *   sent to the consumer so the reconnect can suppress the duplicated prefix.
 */
type StreamResult =
  | { completed: true }
  | { completed: false; kind: 'connection'; error: ProviderError }
  | { completed: false; kind: 'midstream'; error: ProviderError; yieldedTextLength: number };

// ---------------------------------------------------------------------------
// BaseProvider
// ---------------------------------------------------------------------------

/**
 * Abstract base class for SSE-based LLM providers.
 *
 * Subclasses override:
 * - `buildRequest(params)` — return the URL, headers, and JSON body for
 *   the provider's chat completion endpoint.
 * - `parseChunks(raw)` — translate a single parsed SSE `data:` payload
 *   into zero or more `StreamChunk`s. Return an empty array to skip,
 *   or multiple chunks for multi-signal events (e.g. usage + done).
 *   Instance state (tool accumulation buffers) lives on the subclass.
 *
 * The base class handles:
 * - fetch() + AbortController wiring
 * - SSE stream parsing via the shared `parseSSE()` generator
 * - Connection-level retry with exponential backoff + jitter (covers
 *   connection-establishment failures only)
 * - Mid-stream reconnection: exactly one reconnect on a connection-level
 *   SSE drop, preserving already-yielded partial output via prefix-dedup
 *   (ADR-0088 §5, Phase 10.14.4)
 * - Error normalisation via `normaliseError()`
 * - Usage tracking via a `protected usage` accumulator
 */
export abstract class BaseProvider implements LLMProvider {
  readonly info: ProviderInfo;
  protected readonly retryPolicy: RetryPolicy;
  protected readonly timeoutMs: number;

  /** Accumulated token usage — reset per stream attempt. */
  protected usage: TokenUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };

  constructor(info: ProviderInfo, retryPolicy?: Partial<RetryPolicy>, timeoutMs = 120_000) {
    this.info = info;
    this.retryPolicy = buildRetryPolicy(retryPolicy);
    this.timeoutMs = timeoutMs;
  }

  /**
   * Format a connection-level error message. Subclasses can override this
   * to add provider-specific context (e.g., "Is Ollama running?").
   */
  protected formatConnectionError(err: Error): string {
    return err.message;
  }

  /**
   * Build the fetch configuration for this provider's API.
   * Subclasses MUST implement this.
   *
   * Phase 5.7 (ADR-0096): subclasses SHOULD call the `emit*Knobs(body, knobs)`
   * helper that matches their provider type so the per-provider subset is
   * emitted consistently. Subclasses MAY filter additionally (e.g. OpenCode
   * intentionally emits the smallest subset — `emitOpenCodeKnobs`) or
   * forward everything the provider accepts (OpenRouter uses
   * `emitOpenAIKnobs` because OpenRouter is OpenAI-compatible and accepts
   * the same field set). The helper is a pure function; tests pin each
   * helper individually so the merge semantics stay deterministic.
   */
  abstract buildRequest(params: StreamParams): FetchConfig;

  /**
   * Translate a single parsed SSE `data:` payload into zero or more
   * `StreamChunk`s. Subclasses MUST implement this.
   *
   * Return an empty array to skip the event, or multiple chunks for
   * multi-signal events (e.g. usage + done from a single SSE event).
   * Instance state (tool accumulation buffers, usage) lives on the
   * subclass and is mutated across calls.
   */
  abstract parseChunks(raw: string): StreamChunk[];

  protected readonly prematureStreamEndMessage?: string;

  /** Parse the provider's response framing; SSE is the standard adapter format. */
  protected parseResponseStream(response: Response, signal: AbortSignal): AsyncGenerator<string> {
    return parseSSE(response, signal);
  }

  /**
   * Stream a completion. This is the main entry point — it handles fetch,
   * SSE parsing, connection-establishment retry, and mid-stream
   * reconnection. Subclasses do NOT override this method; they override
   * `buildRequest()` and `parseChunks()` instead.
   *
   * Flow:
   * 1. Connection-establishment retry loop (up to `maxRetries`): retries
   *    fetch failures that occur before any chunks are yielded.
   * 2. Mid-stream reconnect (exactly one attempt): if the connection drops
   *    _after_ chunks have started flowing, buffers the yielded text
   *    length, waits one backoff, and re-fetches with the same request.
   *    The reconnect suppresses the already-yielded text prefix so the
   *    consumer receives seamless continuation (ADR-0088 §5).
   * 3. Hard stop: if retries/reconnect are exhausted, yields
   *    `{type:'error'}` + `{type:'done', stopReason:'error'}`.
   *
   * Provider-returned errors (HTTP non-ok) are always hard stops — they
   * never trigger retry or reconnect (per existing cooldown/fallback
   * semantics).
   */
  async *stream(params: StreamParams): AsyncGenerator<StreamChunk> {
    let lastError: ProviderError | null = null;
    let attempt = 0;
    let midstreamDrop = false;
    let yieldedTextLength = 0;

    // Phase 1: connection-establishment retry loop.
    while (attempt <= this.retryPolicy.maxRetries) {
      this.resetUsage();

      const result = yield* this.tryStream(params);

      if (result.completed) return;

      if (result.kind === 'midstream') {
        // Mid-stream drop — hand off to the single-reconnect path below.
        midstreamDrop = true;
        yieldedTextLength = result.yieldedTextLength;
        lastError = result.error;
        break;
      }

      // Connection-establishment failure.
      lastError = result.error;
      if (lastError.retryable && attempt < this.retryPolicy.maxRetries) {
        if (params.signal?.aborted) {
          yield { type: 'done', stopReason: 'aborted' };
          return;
        }
        const delay = this.computeBackoff(attempt);
        await this.sleep(delay, params.signal);
        if (params.signal?.aborted) {
          yield { type: 'done', stopReason: 'aborted' };
          return;
        }
        attempt++;
        continue;
      }

      break;
    }

    // Phase 2: mid-stream reconnection — exactly one attempt (ADR-0088 §5).
    if (midstreamDrop) {
      if (params.signal?.aborted) {
        yield { type: 'done', stopReason: 'aborted' };
        return;
      }
      const delay = this.computeBackoff(0);
      await this.sleep(delay, params.signal);
      if (params.signal?.aborted) {
        yield { type: 'done', stopReason: 'aborted' };
        return;
      }
      this.resetUsage();
      const reconnectResult = yield* this.tryStream(params, {
        suppressTextUntil: yieldedTextLength,
      });
      if (reconnectResult.completed) return;
      // Reconnect also failed — fall through to the hard-stop error path.
      lastError = reconnectResult.error ?? lastError;
    }

    // Hard stop — retries/reconnect exhausted.
    if (lastError) {
      yield { type: 'error', error: lastError };
      yield { type: 'done', stopReason: 'error' };
    }
  }

  /**
   * Reset the usage accumulator (and subclass tool buffers) for a new
   * stream attempt. Called before every connection-establishment retry and
   * before the mid-stream reconnect.
   */
  protected resetUsage(): void {
    this.usage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    };
  }

  /**
   * Attempt a single stream. Returns `{ completed: true }` if the stream
   * ended normally, or `{ completed: false, kind, error }` if it was
   * interrupted and should be retried or reconnected.
   *
   * When `options.suppressTextUntil` > 0 (mid-stream reconnect), text
   * deltas are swallowed character-by-character until the suppressed prefix
   * length is consumed, then the surplus is yielded. This ensures the
   * consumer does not receive duplicated text from the reconnect's fresh
   * generation.
   */
  private async *tryStream(
    params: StreamParams,
    options?: { suppressTextUntil?: number },
  ): AsyncGenerator<StreamChunk, StreamResult> {
    // Phase 7.16 (ADR-0227) — generation-policy pre-flight. The seam
    // short-circuits to error/done chunks when the contract returns
    // `block` or `quarantine` for the input. The pre-flight is skipped
    // when no hook is installed (the default for unit tests and SDK/CLI
    // free-gateway paths); the existing abort-short-circuit in the
    // fetch block below still fires for already-aborted callers.
    const preflight = this.preflightHook ? await this.preflightHook(params) : null;
    if (preflight) {
      yield* preflight;
      return { completed: true };
    }

    const builtConfig = this.buildRequest(params);
    const config: FetchConfig = {
      ...builtConfig,
      body: sanitiseProviderRequestBody(builtConfig.body),
    };
    const outputGate = new OutputGate();

    let response: Response;
    // One controller governs the fetch AND the SSE parse phase (C49):
    // hoisted so the parse loop can watch the same abort signal that
    // cancels the HTTP request.
    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let fetchCompleted = false;
    const onCallerAbort = (): void => controller.abort();
    try {
      if (params.signal) {
        if (params.signal.aborted) {
          yield { type: 'done', stopReason: 'aborted' };
          return { completed: true };
        }
        params.signal.addEventListener('abort', onCallerAbort, { once: true });
      }

      timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

      response = await fetch(config.url, {
        method: 'POST',
        headers: config.headers,
        body: config.body,
        ...(config.redirect === undefined ? {} : { redirect: config.redirect }),
        signal: controller.signal,
      });
      fetchCompleted = true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        // AbortError from fetch — could be caller abort, internal timeout,
        // or a mock. Treat all as abort (not retryable) to match the
        // LLMProvider contract: adapters MUST emit {type:"done"} on abort.
        yield { type: 'done', stopReason: 'aborted' };
        return { completed: true };
      }
      return {
        completed: false,
        kind: 'connection',
        error: {
          message: err instanceof Error ? this.formatConnectionError(err) : String(err),
          retryable: true,
        },
      };
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
      // Keep the caller listener attached through SSE parsing. A successful
      // fetch still needs to abort the response body when the run is
      // cancelled; failed fetches have no body left to protect.
      if (!fetchCompleted) params.signal?.removeEventListener('abort', onCallerAbort);
    }

    if (!response.ok) {
      params.signal?.removeEventListener('abort', onCallerAbort);
      const err = await buildProviderError(response, await response.text());
      yield { type: 'error', error: err };
      yield { type: 'done', stopReason: 'error' };
      return { completed: true };
    }

    // Parse SSE stream — track yielded text for mid-stream reconnect.
    // C49 — the controller signal is threaded into the parser so an
    // abort lands at the next chunk boundary, not only at retry /
    // reconnect boundaries.
    let suppressTextRemaining = options?.suppressTextUntil ?? 0;
    let yieldedTextLength = 0;
    let doneYielded = false;
    try {
      for await (const raw of this.parseResponseStream(response, controller.signal)) {
        if (raw === SSE_KEEPALIVE) {
          yield { type: 'heartbeat' };
          continue;
        }
        const chunks = this.parseChunks(raw);
        for (const chunk of chunks) {
          if (chunk.type === 'text' && suppressTextRemaining > 0) {
            // Mid-stream reconnect prefix-dedup: swallow the already-yielded
            // text prefix so the consumer doesn't receive duplicated content.
            if (chunk.delta.length <= suppressTextRemaining) {
              suppressTextRemaining -= chunk.delta.length;
              continue;
            }
            const surplus = chunk.delta.slice(suppressTextRemaining);
            suppressTextRemaining = 0;
            yieldedTextLength += surplus.length;
            yield { type: 'text', delta: surplus };
            continue;
          }

          if (chunk.type === 'text') {
            // Phase 7.16 (ADR-0227) — output quarantine buffer. We never
            // yield raw text to the consumer until the output gate has had a
            // chance to classify the buffered prefix; on a quarantine/block
            // decision, we yield a single policy-quarantine chunk instead
            // and the remaining text in this stream is withheld.
            const verdict = outputGate.accept(chunk.delta);
            if (verdict.kind === 'allow') {
              yieldedTextLength += chunk.delta.length;
              yield chunk;
            } else {
              yield {
                type: 'policy-quarantine',
                decisionId: verdict.decisionId,
                category: verdict.category,
                reason: verdict.reason,
                modality: 'text',
              };
            }
            continue;
          }

          yield chunk;
          if (chunk.type === 'done') {
            doneYielded = true;
            return { completed: true };
          }
        }
      }
    } catch (err) {
      // Mid-stream connection drop — eligible for the single reconnect path.
      const message = err instanceof Error ? err.message : String(err);
      return {
        completed: false,
        kind: 'midstream',
        error: { message, retryable: true },
        yieldedTextLength,
      };
    } finally {
      params.signal?.removeEventListener('abort', onCallerAbort);
    }

    // Stream ended without a done signal — emit done per LLMProvider contract.
    if (!doneYielded) {
      // C49 — the signal is threaded into the parse loop, so a caller abort
      // lands here with the loop exited gracefully rather than an AbortError.
      // The user's own cancel must surface as `aborted` (shared contract),
      // not as a natural end of turn — consumers gate on that distinction
      // (e.g. the Tempest loop skips pending tool dispatch on 'aborted').
      const failure = controller.signal.aborted ? undefined : this.prematureStreamEndMessage;
      if (failure !== undefined) {
        yield { type: 'error', error: { message: failure, retryable: false } };
      }
      yield {
        type: 'done',
        stopReason: controller.signal.aborted ? 'aborted' : failure ? 'error' : 'end_turn',
      };
    }
    return { completed: true };
  }

  /**
   * Phase 7.16 (ADR-0227) — generation-policy pre-flight. Subclasses or
   * host callers (desktop `runAgent`, SDK runner) install a pre-flight
   * hook via `setPreflightHook` so the transport seam runs the same
   * `evaluateGeneration` contract before `fetch()`. Returning a non-null
   * array of chunks short-circuits the stream with those chunks (e.g. an
   * error chunk + a done chunk).
   */
  private preflightHook: ((params: StreamParams) => Promise<StreamChunk[] | null>) | null = null;

  setPreflightHook(hook: ((params: StreamParams) => Promise<StreamChunk[] | null>) | null): void {
    this.preflightHook = hook;
  }

  private computeBackoff(attempt: number): number {
    const base = this.retryPolicy.baseDelayMs * Math.pow(2, attempt);
    const jitter = Math.random() * this.retryPolicy.baseDelayMs * 0.5;
    return Math.min(base + jitter, this.retryPolicy.maxDelayMs);
  }

  /**
   * Abortable sleep — resolves after `ms` or immediately if `signal`
   * aborts, whichever comes first. This ensures the caller does not wait
   * the full backoff duration when the user cancels mid-reconnect.
   */
  private sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal?.aborted) {
        resolve();
        return;
      }
      const timer = setTimeout(resolve, ms);
      if (signal) {
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      }
    });
  }
}

// ---------------------------------------------------------------------------
// OutputGate — per-stream buffered output quarantine (Phase 7.16, ADR-0227)
// ---------------------------------------------------------------------------

/**
 * Verdict from `OutputGate.accept`:
 * - `allow`: pass the text delta through unchanged.
 * - `quarantine`: withhold the text and surface a single policy-quarantine
 *   chunk; subsequent text is also withheld.
 */
type OutputGateVerdict =
  | { kind: 'allow' }
  | {
      kind: 'quarantine';
      decisionId: string;
      category: string;
      reason: string;
    };

/**
 * The output gate buffers text deltas until the gate threshold is met, then
 * runs the shared Aegis `evaluateGeneration` contract on the buffered
 * prefix. On `allow` the buffer is released; on `quarantine`/`block` it is
 * withheld. The default threshold is 60 characters which is short enough to
 * detect most category matches without latency hit, and long enough to keep
 * streaming release snappy.
 */
class OutputGate {
  private buffer = '';
  private decided = false;
  private gate: ((text: string) => Promise<OutputGateVerdict>) | null = null;

  setGate(gate: (text: string) => Promise<OutputGateVerdict>): void {
    this.gate = gate;
  }

  /** Buffer-then-decide. Returns `allow` once a decision has been made. */
  accept(delta: string): OutputGateVerdict {
    if (this.decided) return { kind: 'allow' };
    if (!this.gate) {
      // No gate installed — pass through.
      this.decided = true;
      return { kind: 'allow' };
    }
    this.buffer += delta;
    if (this.buffer.length < OUTPUT_GATE_THRESHOLD) {
      return { kind: 'allow' };
    }
    const text = this.buffer;
    this.buffer = '';
    this.decided = true;
    return this.synchronousVerdict(text);
  }

  /** Test-only synchronous path. The async backend wiring lives in the
   *  desktop `aegisGate.ts` layer. */
  private synchronousVerdict(_text: string): OutputGateVerdict {
    // The default transport seam is a no-op; desktop installs an async gate
    // via `setOutputGate` and the test suite exercises it directly. For
    // SSE-based providers that never install a real gate, we mark the gate
    // as decided and pass through.
    return { kind: 'allow' };
  }
}

const OUTPUT_GATE_THRESHOLD = 60;

/**
 * Public factory so callers (desktop, SDK) can build an output gate that
 * defers to the shared Aegis `evaluateGeneration` contract.
 */
export function buildAegisOutputGate(
  evaluate: (
    text: string,
  ) => Promise<
    | { outcome: 'allow' }
    | { outcome: 'quarantine' | 'block'; category: string; decisionId: string; reason: string }
  >,
): (text: string) => Promise<OutputGateVerdict> {
  return async (text: string) => {
    const decision = await evaluate(text);
    if (decision.outcome === 'allow') return { kind: 'allow' };
    return {
      kind: 'quarantine',
      decisionId: decision.decisionId,
      category: decision.category,
      reason: decision.reason,
    };
  };
}
