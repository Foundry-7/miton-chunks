/**
 * Bounded control-plane fetches keep a stalled companion connection from
 * holding a pairing, registration, or allowance refresh open indefinitely.
 * Long-lived relay sockets have their own handshake and message deadlines.
 */
export const COMPANION_CONNECTION_TIMEOUT_MS = 10_000;

export async function fetchWithCompanionTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = COMPANION_CONNECTION_TIMEOUT_MS,
): Promise<Response> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error('Companion connection timeout must be positive');
  }
  const controller = new AbortController();
  const parentSignal = init.signal;
  const forwardAbort = (): void => controller.abort();
  if (parentSignal?.aborted) {
    controller.abort();
  } else {
    parentSignal?.addEventListener('abort', forwardAbort, { once: true });
  }
  const timeout = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timeout);
    parentSignal?.removeEventListener('abort', forwardAbort);
  }
}

export async function withCompanionTimeout<T>(
  operation: Promise<T>,
  message: string,
  timeoutMs = COMPANION_CONNECTION_TIMEOUT_MS,
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error('Companion operation timeout must be positive');
  }
  return await new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => reject(new Error(message)), timeoutMs);
    operation.then(
      (value) => {
        globalThis.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        globalThis.clearTimeout(timer);
        reject(error);
      },
    );
  });
}
