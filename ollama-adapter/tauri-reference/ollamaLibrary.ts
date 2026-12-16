import { parseOllamaLibraryPages, type LocalModelCandidate } from '@miton/providers';
import { callTauri } from '@/lib/tauriInvoke';

interface OllamaLibrarySearchPayload {
  readonly pages: readonly unknown[];
  readonly pageCount?: unknown;
  readonly truncated?: unknown;
}

export interface OllamaLibraryResult {
  readonly models: readonly LocalModelCandidate[];
  readonly pageCount: number;
  readonly truncated: boolean;
}

function isPayload(value: unknown): value is OllamaLibrarySearchPayload {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as { pages?: unknown }).pages)
  );
}

/** Fetch the official Ollama library through the Rust egress-accounted host. */
export async function fetchOllamaLibrary(query = ''): Promise<OllamaLibraryResult> {
  const payload = await callTauri<unknown>('ollama_library_search', { query });
  if (!isPayload(payload)) {
    throw new Error('The Ollama library did not return a usable catalogue.');
  }
  const pages = payload.pages.filter((page): page is string => typeof page === 'string');
  if (pages.length === 0) {
    throw new Error('The Ollama library returned no catalogue pages.');
  }
  const models = parseOllamaLibraryPages(pages);
  return {
    models,
    pageCount:
      typeof payload.pageCount === 'number' && Number.isFinite(payload.pageCount)
        ? payload.pageCount
        : pages.length,
    truncated: payload.truncated === true,
  };
}
