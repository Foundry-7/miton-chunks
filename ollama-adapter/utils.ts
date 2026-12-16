import { isQuotaExhaustedError, parseTolerantJson, type ProviderError } from './shared-types';

/**
 * Parse an SSE (Server-Sent Events) byte stream from a fetch Response and
 * yield the raw `data` payloads of each event that carries one.
 *
 * `signal` (C49, deferred-task Wave 7): when supplied, the loop checks it
 * before every `reader.read()` and cancels the underlying stream when it
 * aborts — so a mid-token Stop lands at the next chunk boundary instead of
 * waiting for the transport's own backoff/reconnect boundary.
 */
/**
 * Sentinel `parseSSE` yields for comment / `event:` / `id:` lines.
 * Adapters must not JSON.parse this; `BaseProvider` maps it to a heartbeat
 * so ADR-0021's stall watchdog resets on a live connection that is not yet
 * producing tokens (Anthropic pings during thinking, MiniMax large tool args).
 */
export const SSE_KEEPALIVE = ':keepalive';

export async function* parseSSE(
  response: Response,
  signal?: AbortSignal,
): AsyncGenerator<string, void, undefined> {
  const reader = response.body?.getReader();
  if (!reader) {
    yield* [];
    return;
  }

  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      if (signal?.aborted) {
        await reader.cancel();
        return;
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (signal?.aborted) {
        await reader.cancel();
        return;
      }
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const rawLine = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 1);
        const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
        if (line.startsWith('data:')) {
          const data = line.startsWith('data: ') ? line.slice(6) : line.slice(5);
          if (data === '[DONE]') return;
          yield data;
        } else if (line.startsWith(':') || line.startsWith('event:') || line.startsWith('id:')) {
          // SSE comments (`: ping`) and field lines prove the socket is alive
          // even when no `data:` payload has arrived yet.
          yield SSE_KEEPALIVE;
        }
        newlineIdx = buffer.indexOf('\n');
      }
    }

    // Flush remaining buffer (handles non-newline-terminated final event).
    const remainingLine = buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer;
    if (remainingLine.startsWith('data:')) {
      const data = remainingLine.startsWith('data: ')
        ? remainingLine.slice(6)
        : remainingLine.slice(5);
      if (data !== '[DONE]') yield data;
    }
  } finally {
    reader.releaseLock();
  }
}

/** Parse a newline-delimited JSON response stream, such as Ollama `/api/chat`. */
export async function* parseNDJSON(
  response: Response,
  signal?: AbortSignal,
): AsyncGenerator<string, void, undefined> {
  const reader = response.body?.getReader();
  if (!reader) return;

  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      if (signal?.aborted) {
        await reader.cancel();
        return;
      }
      const { done, value } = await reader.read();
      if (signal?.aborted) {
        await reader.cancel();
        return;
      }
      if (done) {
        buffer += decoder.decode();
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 1);
        if (line.length > 0) yield line;
        newlineIdx = buffer.indexOf('\n');
      }
    }

    const finalLine = buffer.trim();
    if (finalLine.length > 0) yield finalLine;
  } finally {
    reader.releaseLock();
  }
}

/**
 * Build a retryable `ProviderError` from an HTTP status and response body.
 */
export async function buildProviderError(response: Response, body: string): Promise<ProviderError> {
  let message = `${response.status} ${response.statusText}`;
  let code: string | undefined;

  const parsed = parseTolerantJson(body);
  if (parsed.ok) {
    if (typeof parsed.value === 'object' && parsed.value !== null && !Array.isArray(parsed.value)) {
      const error = (parsed.value as Record<string, unknown>).error;
      if (typeof error === 'object' && error !== null && !Array.isArray(error)) {
        const errorRecord = error as Record<string, unknown>;
        if (errorRecord.message) message = String(errorRecord.message);
        if (errorRecord.code) code = String(errorRecord.code);
      }
    }
  } else if (parsed.raw.length < 512 && parsed.reason !== 'empty') {
    // Plain-text and redacted bodies remain useful diagnostics, but empty
    // responses should retain the HTTP status rather than becoming blank.
    message = parsed.raw;
  }

  return {
    message,
    code,
    status: response.status,
    retryable:
      !isQuotaExhaustedError({ message, status: response.status, code }) &&
      (response.status === 429 || response.status >= 500),
  };
}

// ---------------------------------------------------------------------------
// Stream watchdog — stall detection utility (ADR-0021)
// ---------------------------------------------------------------------------

export interface StreamWatchdog {
  /** Call this every time a chunk is received to reset the stall timer. */
  reset(): void;
  /** Call this when the stream ends (normally or via error) to disarm. */
  clear(): void;
}

/**
 * Create a watchdog timer that fires `onStall` if no data arrives within
 * `timeoutMs` milliseconds. The timer resets on every `reset()` call.
 *
 * Used by the Tempest loop to detect silent provider stalls.
 */
export function createWatchdog(timeoutMs: number, onStall: () => void): StreamWatchdog {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const arm = (): void => {
    clear();
    timer = setTimeout(() => {
      timer = null;
      onStall();
    }, timeoutMs);
  };

  function clear(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  return {
    reset(): void {
      arm();
    },
    clear,
  };
}

/**
 * Strip JSON Schema keywords Gemini's `FunctionDeclaration.parameters` rejects.
 *
 * Prompt/tool audit (P-13). Gemini accepts a restricted OpenAPI-flavoured
 * subset, not full JSON Schema: `oneOf`/`anyOf`/`allOf`, `additionalProperties`,
 * `$schema` and `$ref` are not part of it, and a declaration carrying them can
 * be rejected outright. `ocr_image` ships a `oneOf`, so this is not
 * hypothetical.
 *
 * Only the unsupported keywords are removed — the properties they constrain
 * stay, so the model still sees every parameter and its type. The lost
 * constraint is re-established where it belongs: `checkToolInput` validates
 * `oneOf` in the dispatcher regardless of which provider produced the call.
 *
 * Recurses through `properties` and `items` so a nested object is cleaned too.
 * Pure — never mutates the input.
 */
const GEMINI_UNSUPPORTED_SCHEMA_KEYWORDS = [
  'oneOf',
  'anyOf',
  'allOf',
  'not',
  'additionalProperties',
  '$schema',
  '$ref',
  '$defs',
  'definitions',
] as const;

export function stripUnsupportedSchemaKeywords(
  schema: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(schema)) {
    if ((GEMINI_UNSUPPORTED_SCHEMA_KEYWORDS as readonly string[]).includes(key)) {
      continue;
    }
    if (key === 'properties' && isPlainObject(value)) {
      const properties: Record<string, unknown> = {};
      for (const [propName, propSchema] of Object.entries(value)) {
        properties[propName] = isPlainObject(propSchema)
          ? stripUnsupportedSchemaKeywords(propSchema)
          : propSchema;
      }
      out[key] = properties;
      continue;
    }
    if (key === 'items' && isPlainObject(value)) {
      out[key] = stripUnsupportedSchemaKeywords(value);
      continue;
    }
    out[key] = value;
  }

  return out;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
