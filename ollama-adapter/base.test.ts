import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BaseProvider, sanitiseProviderRequestBody, type FetchConfig } from './base';
import {
  validateKnobs,
  emitAnthropicKnobs,
  emitOpenAIKnobs,
  emitGeminiKnobs,
  emitOllamaKnobs,
  emitOpenCodeKnobs,
} from './knobs';
import type { StreamChunk, StreamParams, ProviderInfo } from './shared-types';

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

/**
 * Build a mock SSE Response whose body yields the given `data:` payloads
 * one at a time via a ReadableStream `pull()` source. When `dropAfter` is
 * set, the stream errors (simulating a connection drop) after yielding that
 * many events — the reader receives `dropAfter` chunks, then the next
 * `read()` rejects.
 */
function makeSSEResponse(
  dataLines: string[],
  options?: { dropAfter?: number; stallAfter?: number },
): Response {
  const encoder = new TextEncoder();
  const { dropAfter, stallAfter } = options ?? {};
  let index = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (dropAfter !== undefined && index >= dropAfter) {
        controller.error(new Error('Connection dropped mid-stream'));
        return;
      }
      if (index >= dataLines.length) {
        if (stallAfter !== undefined) {
          // Never close or error — the consumer is expected to abort.
          return;
        }
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(`data: ${dataLines[index]}\n\n`));
      index++;
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

/** OpenAI-shaped text delta SSE payload. */
function textDelta(content: string): string {
  return JSON.stringify({ choices: [{ delta: { content } }] });
}

/** OpenAI-shaped usage+finish SSE payload. */
function usageFinish(): string {
  return JSON.stringify({
    choices: [{ finish_reason: 'stop', delta: {} }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  });
}

/** OpenAI-shaped tool-call SSE payload (start + args + end in one event). */
function toolCall(id: string, name: string, args: Record<string, unknown>): string {
  return JSON.stringify({
    choices: [
      {
        finish_reason: 'tool_calls',
        delta: {
          tool_calls: [
            {
              index: 0,
              id,
              type: 'function',
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        },
      },
    ],
  });
}

const TEST_INFO: ProviderInfo = {
  id: 'test',
  name: 'Test',
  providerType: 'openai',
  models: [],
  requiresCredentials: false,
};

const BASE_PARAMS: StreamParams = {
  model: 'test-model',
  messages: [{ role: 'user', content: 'Hello' }],
};

describe('sanitiseProviderRequestBody', () => {
  it('rewrites redaction tokens in nested tool-call JSON', () => {
    const body = JSON.stringify({
      messages: [
        {
          role: 'assistant',
          tool_calls: [
            {
              function: {
                arguments: JSON.stringify({
                  path: '[REDACTED:file-path] Projects/App/index.html',
                }),
              },
            },
          ],
        },
      ],
    });

    const parsed = JSON.parse(sanitiseProviderRequestBody(body)) as {
      messages: Array<{
        tool_calls: Array<{ function: { arguments: string } }>;
      }>;
    };
    const argumentsJson = parsed.messages[0]?.tool_calls[0]?.function.arguments ?? '{}';
    const argumentsValue = JSON.parse(argumentsJson) as { path: string };

    expect(argumentsValue.path).toBe('(file-path redacted) Projects/App/index.html');
    expect(JSON.stringify(parsed)).not.toContain('[REDACTED:');
  });
});

// ---------------------------------------------------------------------------
// Test provider — OpenAI-compatible wire format
// ---------------------------------------------------------------------------

interface TestToolBuf {
  id: string;
  name: string;
  args: string;
}

class TestProvider extends BaseProvider {
  private toolCallBufs: Map<number, TestToolBuf> = new Map();

  buildRequest(_params: StreamParams): FetchConfig {
    return { url: 'https://test.example.com/v1/chat/completions', headers: {}, body: '{}' };
  }

  protected resetUsage(): void {
    super.resetUsage();
    this.toolCallBufs = new Map();
  }

  parseChunks(raw: string): StreamChunk[] {
    try {
      const event = JSON.parse(raw) as {
        choices?: Array<{
          delta?: {
            content?: string;
            tool_calls?: Array<{
              index: number;
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
          finish_reason?: string;
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const chunks: StreamChunk[] = [];
      const choice = event.choices?.[0];

      if (choice?.delta?.content) {
        chunks.push({ type: 'text', delta: choice.delta.content });
      }

      if (choice?.delta?.tool_calls) {
        for (const tc of choice.delta.tool_calls) {
          if (tc.id && tc.function?.name) {
            this.toolCallBufs.set(tc.index, {
              id: tc.id,
              name: tc.function.name,
              args: tc.function.arguments ?? '',
            });
            chunks.push({ type: 'tool_use_start', id: tc.id, name: tc.function.name });
            if (tc.function.arguments) {
              chunks.push({
                type: 'tool_use_delta',
                id: tc.id,
                inputDelta: tc.function.arguments,
              });
            }
          }
        }
      }

      if (choice?.finish_reason) {
        for (const [, buf] of this.toolCallBufs) {
          let parsed: Record<string, unknown> = {};
          try {
            parsed = JSON.parse(buf.args) as Record<string, unknown>;
          } catch {
            // leave empty
          }
          chunks.push({ type: 'tool_use_end', id: buf.id, input: parsed });
        }
        this.toolCallBufs.clear();

        if (event.usage) {
          this.usage.inputTokens = event.usage.prompt_tokens ?? 0;
          this.usage.outputTokens = event.usage.completion_tokens ?? 0;
          chunks.push({ type: 'usage', usage: { ...this.usage } });
        }
        const reason = choice.finish_reason === 'tool_calls' ? 'tool_use' : 'end_turn';
        chunks.push({ type: 'done', stopReason: reason });
      }
      return chunks;
    } catch {
      return [];
    }
  }
}

/** Collect all chunks from a provider stream into an array. */
async function collect(gen: AsyncGenerator<StreamChunk>): Promise<StreamChunk[]> {
  const out: StreamChunk[] = [];
  for await (const chunk of gen) out.push(chunk);
  return out;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('BaseProvider — mid-stream reconnection (ADR-0088 §5, Phase 10.14.4)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('preserves partial output on a mid-stream drop and resumes via reconnect', async () => {
    // Attempt 1: yields "Hello " then the connection drops.
    // Reconnect: yields "Hello " (suppressed) + "World" (surplus) + done.
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeSSEResponse([textDelta('Hello ')], { dropAfter: 1 }))
      .mockResolvedValueOnce(
        makeSSEResponse([textDelta('Hello '), textDelta('World'), usageFinish()]),
      );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new TestProvider(TEST_INFO, { maxRetries: 2, baseDelayMs: 1 });
    const chunks = await collect(provider.stream(BASE_PARAMS));

    // Consumer receives: "Hello " (attempt 1) + "World" (reconnect surplus)
    // + usage + done. The "Hello " from the reconnect is suppressed.
    const text = chunks
      .filter((c) => c.type === 'text')
      .map((c) => c.delta)
      .join('');
    expect(text).toBe('Hello World');

    const done = chunks.find((c) => c.type === 'done');
    expect(done).toEqual({ type: 'done', stopReason: 'end_turn' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('falls through to a hard-stop error when the reconnect also fails', async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeSSEResponse([textDelta('Hello ')], { dropAfter: 1 }))
      .mockResolvedValueOnce(makeSSEResponse([textDelta('Hello ')], { dropAfter: 1 }));
    vi.stubGlobal('fetch', fetchMock);

    const provider = new TestProvider(TEST_INFO, { maxRetries: 2, baseDelayMs: 1 });
    const chunks = await collect(provider.stream(BASE_PARAMS));

    // Partial text preserved + error + done(error).
    const text = chunks
      .filter((c) => c.type === 'text')
      .map((c) => c.delta)
      .join('');
    expect(text).toBe('Hello ');

    const error = chunks.find((c) => c.type === 'error');
    expect(error).toBeDefined();
    expect(error?.type === 'error' && error.error.retryable).toBe(true);

    const done = chunks.find((c) => c.type === 'done');
    expect(done).toEqual({ type: 'done', stopReason: 'error' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries connection-establishment failures (pre-stream) via the retry loop, not reconnect', async () => {
    // First fetch: connection error (throws before any chunks).
    // Second fetch: full successful stream.
    const fetchMock = vi.fn();
    fetchMock
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValueOnce(makeSSEResponse([textDelta('Hello World'), usageFinish()]));
    vi.stubGlobal('fetch', fetchMock);

    const provider = new TestProvider(TEST_INFO, { maxRetries: 2, baseDelayMs: 1 });
    const chunks = await collect(provider.stream(BASE_PARAMS));

    // Full text from the retry — no partial/dedup needed.
    const text = chunks
      .filter((c) => c.type === 'text')
      .map((c) => c.delta)
      .join('');
    expect(text).toBe('Hello World');

    const done = chunks.find((c) => c.type === 'done');
    expect(done).toEqual({ type: 'done', stopReason: 'end_turn' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does NOT reconnect on a provider-returned HTTP error (hard stop)', async () => {
    const fetchMock = vi.fn();
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: 'Rate limited' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new TestProvider(TEST_INFO, { maxRetries: 2, baseDelayMs: 1 });
    const chunks = await collect(provider.stream(BASE_PARAMS));

    const error = chunks.find((c) => c.type === 'error');
    expect(error).toBeDefined();
    expect(error?.type === 'error' && error.error.status).toBe(429);

    const done = chunks.find((c) => c.type === 'done');
    expect(done).toEqual({ type: 'done', stopReason: 'error' });

    // Only one fetch — no retry, no reconnect.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('honours abort during the reconnect backoff sleep', async () => {
    const controller = new AbortController();
    // Large baseDelayMs so the backoff sleep is long; the test should still
    // finish quickly because the abortable sleep resolves early.
    const provider = new TestProvider(TEST_INFO, { maxRetries: 0, baseDelayMs: 10_000 });

    const fetchMock = vi.fn();
    fetchMock.mockResolvedValueOnce(makeSSEResponse([textDelta('Hello ')], { dropAfter: 1 }));
    vi.stubGlobal('fetch', fetchMock);

    const chunks: StreamChunk[] = [];
    for await (const chunk of provider.stream({ ...BASE_PARAMS, signal: controller.signal })) {
      chunks.push(chunk);
      if (chunk.type === 'text') {
        // Delay slightly so the generator enters the backoff sleep, then abort.
        setTimeout(() => controller.abort(), 20);
      }
    }

    // Partial text preserved + done(aborted). No second fetch.
    const text = chunks
      .filter((c) => c.type === 'text')
      .map((c) => c.delta)
      .join('');
    expect(text).toBe('Hello ');

    expect(chunks).toContainEqual({ type: 'done', stopReason: 'aborted' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('honours caller abort during the SSE parse phase (C49)', async () => {
    // The stream keeps ticking so the abort can land at the next chunk
    // boundary inside parseSSE (a stalled read would never observe the
    // signal). The parse loop exits gracefully and the tail must emit
    // `aborted` — never a natural `end_turn`.
    const controller = new AbortController();
    let aborted = false;
    controller.signal.addEventListener('abort', () => {
      aborted = true;
    });
    const encoder = new TextEncoder();
    let tickCount = 0;
    const stream = new ReadableStream<Uint8Array>({
      async pull(streamController) {
        // Yield to the macrotask queue so the test's abort timer can fire —
        // a synchronous enqueue loop would starve it (production reads are
        // I/O-bound, so this never happens with a real transport).
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (aborted) {
          streamController.close();
          return;
        }
        const payload = tickCount === 0 ? textDelta('Hello ') : textDelta('tick ');
        tickCount++;
        streamController.enqueue(encoder.encode(`data: ${payload}\n\n`));
      },
    });
    const fetchMock = vi.fn();
    fetchMock.mockResolvedValueOnce(
      new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new TestProvider(TEST_INFO, { maxRetries: 2, baseDelayMs: 1 });
    const chunks: StreamChunk[] = [];
    for await (const chunk of provider.stream({ ...BASE_PARAMS, signal: controller.signal })) {
      chunks.push(chunk);
      if (chunk.type === 'text') {
        setTimeout(() => controller.abort(), 5);
      }
    }

    const text = chunks
      .filter((c) => c.type === 'text')
      .map((c) => c.delta)
      .join('');
    expect(text.startsWith('Hello ')).toBe(true);
    expect(text.length).toBeGreaterThan('Hello '.length);

    // User cancel mid-parse is `aborted`, and no reconnect is attempted.
    expect(chunks).toContainEqual({ type: 'done', stopReason: 'aborted' });
    expect(chunks.filter((c) => c.type === 'done')).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('suppresses the full text prefix when the reconnect yields less text than already received', async () => {
    // Attempt 1: yields "Hello World" (11 chars) then drops.
    // Reconnect: yields "Hello" (5 chars, fully suppressed) + done.
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeSSEResponse([textDelta('Hello World')], { dropAfter: 1 }))
      .mockResolvedValueOnce(makeSSEResponse([textDelta('Hello'), usageFinish()]));
    vi.stubGlobal('fetch', fetchMock);

    const provider = new TestProvider(TEST_INFO, { maxRetries: 2, baseDelayMs: 1 });
    const chunks = await collect(provider.stream(BASE_PARAMS));

    // "Hello World" from attempt 1; nothing new from reconnect (fully suppressed).
    const text = chunks
      .filter((c) => c.type === 'text')
      .map((c) => c.delta)
      .join('');
    expect(text).toBe('Hello World');

    const done = chunks.find((c) => c.type === 'done');
    expect(done).toEqual({ type: 'done', stopReason: 'end_turn' });
  });

  it('yields non-text chunks (tool_use) on reconnect normally, not suppressed', async () => {
    // Attempt 1: yields text "Hi" (2 chars) then drops.
    // Reconnect: yields text "Hi" (suppressed) + a tool call + done.
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeSSEResponse([textDelta('Hi')], { dropAfter: 1 }))
      .mockResolvedValueOnce(
        makeSSEResponse([textDelta('Hi'), toolCall('call-1', 'read', { path: '/x' })]),
      );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new TestProvider(TEST_INFO, { maxRetries: 2, baseDelayMs: 1 });
    const chunks = await collect(provider.stream(BASE_PARAMS));

    // Text: only "Hi" from attempt 1 (the reconnect's "Hi" is suppressed).
    const text = chunks
      .filter((c) => c.type === 'text')
      .map((c) => c.delta)
      .join('');
    expect(text).toBe('Hi');

    // Tool-use chunks from the reconnect are yielded normally.
    expect(chunks).toContainEqual({
      type: 'tool_use_start',
      id: 'call-1',
      name: 'read',
    });
    expect(chunks).toContainEqual({
      type: 'tool_use_end',
      id: 'call-1',
      input: { path: '/x' },
    });
  });

  it('completes normally when no drop occurs (no reconnect attempted)', async () => {
    const fetchMock = vi.fn();
    fetchMock.mockResolvedValueOnce(makeSSEResponse([textDelta('Hello World'), usageFinish()]));
    vi.stubGlobal('fetch', fetchMock);

    const provider = new TestProvider(TEST_INFO, { maxRetries: 2, baseDelayMs: 1 });
    const chunks = await collect(provider.stream(BASE_PARAMS));

    const text = chunks
      .filter((c) => c.type === 'text')
      .map((c) => c.delta)
      .join('');
    expect(text).toBe('Hello World');

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('honours caller abort before the stream starts', async () => {
    const controller = new AbortController();
    controller.abort();

    const provider = new TestProvider(TEST_INFO, { maxRetries: 2, baseDelayMs: 1 });
    const chunks = await collect(provider.stream({ ...BASE_PARAMS, signal: controller.signal }));

    expect(chunks).toEqual([{ type: 'done', stopReason: 'aborted' }]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('clears the request timeout when the caller aborts before fetch settles', async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const fetchMock = vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => reject(new DOMException('The operation was aborted.', 'AbortError')),
              { once: true },
            );
          }),
      );
      vi.stubGlobal('fetch', fetchMock);

      const provider = new TestProvider(TEST_INFO, { maxRetries: 0 }, 120_000);
      const pending = collect(provider.stream({ ...BASE_PARAMS, signal: controller.signal }));
      expect(fetchMock).toHaveBeenCalledTimes(1);

      controller.abort();
      await expect(pending).resolves.toContainEqual({ type: 'done', stopReason: 'aborted' });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('BaseProvider — connection-establishment retry', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('exhausts retries on repeated connection failures and yields a hard-stop error', async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockRejectedValueOnce(new Error('ECONNREFUSED'));
    vi.stubGlobal('fetch', fetchMock);

    const provider = new TestProvider(TEST_INFO, { maxRetries: 2, baseDelayMs: 1 });
    const chunks = await collect(provider.stream(BASE_PARAMS));

    const error = chunks.find((c) => c.type === 'error');
    expect(error).toBeDefined();
    expect(error?.type === 'error' && error.error.retryable).toBe(true);

    const done = chunks.find((c) => c.type === 'done');
    expect(done).toEqual({ type: 'done', stopReason: 'error' });

    // 1 initial + 2 retries = 3 attempts.
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not retry when maxRetries is 0 (e.g. Ollama local)', async () => {
    const fetchMock = vi.fn();
    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    vi.stubGlobal('fetch', fetchMock);

    const provider = new TestProvider(TEST_INFO, { maxRetries: 0, baseDelayMs: 1 });
    const chunks = await collect(provider.stream(BASE_PARAMS));

    expect(chunks.find((c) => c.type === 'error')).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// Phase 5.7 — Per-Turn Model Knobs (ADR-0096) — 5.7.1
// ---------------------------------------------------------------------------

describe('Phase 5.7.1 — ModelKnobs plumbing helpers', () => {
  describe('validateKnobs', () => {
    it('returns undefined for the no-knobs case (provider default)', () => {
      expect(validateKnobs(undefined)).toBeUndefined();
    });

    it('passes through a fully-defined subset unchanged', () => {
      const knobs = {
        temperature: 0.7,
        maxTokens: 8192,
        topP: 0.9,
        frequencyPenalty: 0.1,
        presencePenalty: 0.2,
        reasoningEffort: 'high' as const,
        seed: 42,
      };
      expect(validateKnobs(knobs)).toBe(knobs);
    });

    it('throws on NaN for any numeric field (5.7.1 invalid-value rejection)', () => {
      expect(() => validateKnobs({ temperature: Number.NaN })).toThrow(/finite number/);
      expect(() => validateKnobs({ seed: Number.NaN })).toThrow(/finite number/);
    });

    it('throws on non-number values (5.7.1 invalid-value rejection)', () => {
      // Cast slip-through case — the type system normally catches these
      // but a `JSON.parse` or `as unknown` should not let them reach the wire.
      expect(() => validateKnobs({ temperature: 'hot' as unknown as number })).toThrow(
        /finite number/,
      );
    });

    it('throws only on shape-invalid effort names (ADR-0330 open vocabulary)', () => {
      // 'hard' is a well-formed level name — the catalogue may advertise it.
      expect(validateKnobs({ reasoningEffort: 'hard' as unknown as 'low' })).toEqual({
        reasoningEffort: 'hard',
      });
      expect(() => validateKnobs({ reasoningEffort: '' as unknown as 'low' })).toThrow(
        /reasoningEffort/,
      );
      expect(() => validateKnobs({ reasoningEffort: 'not a level!' as unknown as 'low' })).toThrow(
        /reasoningEffort/,
      );
    });

    it('accepts the whole models.dev effort vocabulary (ADR-0256)', () => {
      // The canonical ladder (ADR-0256) plus the sentinel; the vocabulary is
      // open beyond it (ADR-0330) — the picker narrows per model.
      for (const effort of [
        'none',
        'minimal',
        'low',
        'medium',
        'high',
        'xhigh',
        'max',
        'undefined',
      ] as const) {
        expect(() => validateKnobs({ reasoningEffort: effort })).not.toThrow();
      }
    });
  });

  describe('emitAnthropicKnobs (5.7.1 per-provider table)', () => {
    it('emits temperature / maxTokens / topP / reasoningEffort only', () => {
      const body: Record<string, unknown> = {};
      emitAnthropicKnobs(body, {
        temperature: 0.7,
        maxTokens: 8192,
        topP: 0.9,
        frequencyPenalty: 0.1, // silently dropped
        presencePenalty: 0.2, // silently dropped
        reasoningEffort: 'high',
        seed: 42, // silently dropped
      });
      expect(body.temperature).toBe(0.7);
      expect(body.max_tokens).toBe(8192);
      expect(body.top_p).toBe(0.9);
      // ADR-0259 — with no catalogue/native facts the safe shape is
      // `output_config.effort` alone (no `thinking` block).
      expect(body.thinking).toBeUndefined();
      expect(body.output_config).toEqual({ effort: 'high' });
      expect((body as Record<string, unknown>).frequency_penalty).toBeUndefined();
      expect((body as Record<string, unknown>).presence_penalty).toBeUndefined();
      expect((body as Record<string, unknown>).seed).toBeUndefined();
    });

    it('omits the thinking block when reasoningEffort is "undefined" (default)', () => {
      const body: Record<string, unknown> = {};
      emitAnthropicKnobs(body, { reasoningEffort: 'undefined' });
      expect(body.thinking).toBeUndefined();
    });

    it('does not touch the body when knobs is undefined (provider default)', () => {
      const body: Record<string, unknown> = { model: 'example/model-1' };
      emitAnthropicKnobs(body, undefined);
      expect(body).toEqual({ model: 'example/model-1' });
    });
  });

  describe('emitOpenAIKnobs (5.7.1 per-provider table)', () => {
    it('emits every supported field for the full OpenAI subset', () => {
      const body: Record<string, unknown> = {};
      emitOpenAIKnobs(body, {
        temperature: 0.7,
        maxTokens: 8192,
        topP: 0.9,
        frequencyPenalty: 0.1,
        presencePenalty: 0.2,
        reasoningEffort: 'medium',
        seed: 42,
      });
      expect(body.temperature).toBe(0.7);
      expect(body.max_tokens).toBe(8192);
      expect(body.top_p).toBe(0.9);
      expect((body as Record<string, unknown>).frequency_penalty).toBe(0.1);
      expect((body as Record<string, unknown>).presence_penalty).toBe(0.2);
      expect((body as Record<string, unknown>).reasoning_effort).toBe('medium');
      expect(body.seed).toBe(42);
    });

    it('omits reasoningEffort on the wire when the value is "undefined"', () => {
      const body: Record<string, unknown> = {};
      emitOpenAIKnobs(body, { reasoningEffort: 'undefined' });
      expect((body as Record<string, unknown>).reasoning_effort).toBeUndefined();
    });
  });

  describe('emitGeminiKnobs (5.7.1 per-provider table)', () => {
    it('nests temperature / maxTokens / topP / seed under generationConfig', () => {
      const body: Record<string, unknown> = { contents: [] };
      emitGeminiKnobs(body, {
        temperature: 0.7,
        maxTokens: 8192,
        topP: 0.9,
        seed: 42,
      });
      const cfg = body.generationConfig as Record<string, unknown>;
      expect(cfg.temperature).toBe(0.7);
      expect(cfg.maxOutputTokens).toBe(8192);
      expect(cfg.topP).toBe(0.9);
      expect(cfg.seed).toBe(42);
    });

    it('silently drops frequencyPenalty / presencePenalty / reasoningEffort', () => {
      const body: Record<string, unknown> = { contents: [] };
      emitGeminiKnobs(body, {
        frequencyPenalty: 0.5,
        presencePenalty: 0.6,
        reasoningEffort: 'high',
      });
      expect(body).toEqual({ contents: [] });
    });

    it('merges with an existing generationConfig (does not overwrite unrelated keys)', () => {
      const body: Record<string, unknown> = {
        generationConfig: { candidateCount: 2 },
      };
      emitGeminiKnobs(body, { temperature: 0.7 });
      const cfg = body.generationConfig as Record<string, unknown>;
      expect(cfg.candidateCount).toBe(2);
      expect(cfg.temperature).toBe(0.7);
    });
  });

  describe('emitOllamaKnobs (5.7.1 per-provider table)', () => {
    it('nests temperature / num_predict / top_p / seed under options', () => {
      const body: Record<string, unknown> = { model: 'llama3.3' };
      emitOllamaKnobs(body, {
        temperature: 0.7,
        maxTokens: 8192,
        topP: 0.9,
        seed: 42,
      });
      const opts = body.options as Record<string, unknown>;
      expect(opts.temperature).toBe(0.7);
      expect(opts.num_predict).toBe(8192);
      expect(opts.top_p).toBe(0.9);
      expect(opts.seed).toBe(42);
    });

    it('silently drops frequencyPenalty / presencePenalty / reasoningEffort', () => {
      const body: Record<string, unknown> = { model: 'llama3.3' };
      emitOllamaKnobs(body, {
        frequencyPenalty: 0.5,
        presencePenalty: 0.6,
        reasoningEffort: 'high',
      });
      expect(body.options).toBeUndefined();
    });

    it('does not add an empty options block when no supported knob is set', () => {
      const body: Record<string, unknown> = { model: 'llama3.3' };
      emitOllamaKnobs(body, { frequencyPenalty: 0.5 });
      expect(body.options).toBeUndefined();
    });
  });

  describe('emitOpenCodeKnobs (5.7.1 per-provider table — smallest subset)', () => {
    it('emits supported generation and structured-output knobs', () => {
      const body: Record<string, unknown> = {};
      emitOpenCodeKnobs(body, {
        temperature: 0.7,
        maxTokens: 8192,
        topP: 0.9,
        frequencyPenalty: 0.1,
        presencePenalty: 0.2,
        reasoningEffort: 'high',
        responseFormat: { type: 'json_object' },
        seed: 42,
      });
      expect(body.temperature).toBe(0.7);
      expect(body.max_tokens).toBe(8192);
      expect(body.top_p).toBe(0.9);
      expect((body as Record<string, unknown>).frequency_penalty).toBeUndefined();
      expect((body as Record<string, unknown>).presence_penalty).toBeUndefined();
      expect((body as Record<string, unknown>).reasoning_effort).toBe('high');
      expect(body.response_format).toEqual({ type: 'json_object' });
      expect(body.seed).toBeUndefined();
    });
  });
});
