import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  formatPromptBasedToolInstructions,
  parsePromptBasedToolCalls,
  promptCallsToStreamChunks,
  heuristicSupportsNativeTools,
  nativeToolsFromOllamaShow,
  decodeOllamaShowFacts,
  OLLAMA_SHOW_CACHE_TTL_MS,
  probeOllamaNativeTools,
  ensureOllamaToolSupport,
  clearToolSupportCache,
  getToolSupportVerification,
  resolveNativeToolSupport,
} from './promptTools';
import type { ToolDefinition } from './shared-types';

const TOOLS: ToolDefinition[] = [
  {
    name: 'read_file',
    description: 'Read a file',
    parameters: { type: 'object', properties: { path: { type: 'string' } } },
  },
];

describe('formatPromptBasedToolInstructions', () => {
  it('returns empty string when there are no tools', () => {
    expect(formatPromptBasedToolInstructions([])).toBe('');
  });

  it('lists tools and the fence format', () => {
    const text = formatPromptBasedToolInstructions(TOOLS);
    expect(text).toContain('```tool_call');
    expect(text).toContain('read_file');
    expect(text).toContain('Read a file');
  });

  // Part B3 — prompt-budget guard: a small local model must not spend most
  // of its window on serialised schemas before the conversation starts.

  function fatTool(name: string): ToolDefinition {
    return {
      name,
      description: `${name} tool. Does something useful for the catalogue.`,
      parameters: {
        type: 'object',
        properties: Object.fromEntries(
          Array.from({ length: 12 }, (_, i) => [`param_${i}`, { type: 'string' }]),
        ),
      },
    };
  }

  it('keeps every tool name present when the appendix exceeds its budget', () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      fatTool(`tool_${String(i).padStart(2, '0')}`),
    );
    const text = formatPromptBasedToolInstructions(many, { maxChars: 4_000 });

    for (const tool of many) {
      expect(text).toContain(tool.name);
    }
    // Degraded entries keep one sentence of guidance and lose only the
    // schema block.
    expect(text).toContain('Additional tools (same fenced call shape');
    const schemaBlocks = text.match(/\n {2}parameters:/g)?.length ?? 0;
    expect(schemaBlocks).toBeLessThan(many.length);
    // A late-priority tool degrades to its one-liner.
    expect(text).toContain('- tool_29: tool_29 tool.');
  });

  it('keeps full schemas for priority tools under budget pressure', () => {
    const many = [
      ...Array.from({ length: 40 }, (_, i) => fatTool(`filler_${String(i).padStart(2, '0')}`)),
      { ...fatTool('write'), description: 'Write a file.' },
    ];
    const text = formatPromptBasedToolInstructions(many, { maxChars: 6_000 });
    const writeSection = text.slice(text.indexOf('- write:'), text.indexOf('- filler_'));
    expect(writeSection).toContain('parameters:');
  });

  it('leaves an under-budget appendix untouched by elision', () => {
    const text = formatPromptBasedToolInstructions(TOOLS, { maxChars: 10_000 });
    expect(text).not.toContain('Additional tools (same fenced call shape');
    expect(text).toContain('parameters:');
  });
});

describe('parsePromptBasedToolCalls', () => {
  it('extracts a single fenced call and strips it from text', () => {
    const text = `I will read it.\n\`\`\`tool_call\n{"name":"read_file","arguments":{"path":"a.ts"}}\n\`\`\`\n`;
    const result = parsePromptBasedToolCalls(text);
    expect(result.calls).toEqual([{ name: 'read_file', arguments: { path: 'a.ts' } }]);
    expect(result.cleanedText).toContain('I will read it.');
    expect(result.cleanedText).not.toContain('tool_call');
  });

  it('accepts input as an alias for arguments', () => {
    const text = '```tool_call\n{"name":"read_file","input":{"path":"b.ts"}}\n```';
    const result = parsePromptBasedToolCalls(text);
    expect(result.calls[0]?.arguments).toEqual({ path: 'b.ts' });
  });

  it('ignores malformed fences', () => {
    const text = '```tool_call\nnot-json\n```\nok';
    const result = parsePromptBasedToolCalls(text);
    expect(result.calls).toEqual([]);
    expect(result.cleanedText).toContain('ok');
  });
});

describe('promptCallsToStreamChunks', () => {
  it('emits text then tool_use triples', () => {
    let n = 0;
    const chunks = promptCallsToStreamChunks(
      [{ name: 'read_file', arguments: { path: 'x' } }],
      () => `id-${++n}`,
      'Hello',
    );
    expect(chunks[0]).toEqual({ type: 'text', delta: 'Hello' });
    expect(chunks[1]).toMatchObject({ type: 'tool_use_start', name: 'read_file' });
    expect(chunks[3]).toMatchObject({ type: 'tool_use_end', input: { path: 'x' } });
  });
});

describe('heuristicSupportsNativeTools', () => {
  it('recognises known tool-capable families', () => {
    expect(heuristicSupportsNativeTools('llama3.1:8b')).toBe(true);
    expect(heuristicSupportsNativeTools('qwen2.5-coder:32b')).toBe(true);
    expect(heuristicSupportsNativeTools('tinyllama')).toBe(false);
  });
});

describe('nativeToolsFromOllamaShow', () => {
  it('reads capabilities array', () => {
    expect(nativeToolsFromOllamaShow({ capabilities: ['completion', 'tools'] })).toBe(true);
    expect(nativeToolsFromOllamaShow({ capabilities: ['completion'] })).toBe(false);
  });

  it('detects .Tools in template', () => {
    expect(nativeToolsFromOllamaShow({ template: '{{ .Tools }}' })).toBe(true);
  });

  it('treats an empty capabilities array as an authoritative no-tools answer', () => {
    expect(nativeToolsFromOllamaShow({ capabilities: [] })).toBe(false);
  });
});

describe('probeOllamaNativeTools / ensureOllamaToolSupport', () => {
  beforeEach(() => {
    clearToolSupportCache();
  });

  it('probes /api/show and caches the result', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({ capabilities: ['tools'] }),
    })) as unknown as typeof fetch;

    const first = await ensureOllamaToolSupport('http://localhost:11434', 'llama3.1', fetchImpl);
    const second = await ensureOllamaToolSupport('http://localhost:11434', 'llama3.1', fetchImpl);
    expect(first).toBe(true);
    expect(second).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(resolveNativeToolSupport('http://localhost:11434', 'llama3.1')).toBe(true);
    // Chat-loop audit (R-09): a live probe answer is marked verified so
    // fallback routing can prefer confirmed-tool models over heuristic ones.
    expect(getToolSupportVerification('http://localhost:11434', 'llama3.1')).toBe(true);
  });

  it('falls back to heuristic on network failure', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    await expect(
      probeOllamaNativeTools('http://localhost:11434', 'tinyllama', fetchImpl),
    ).resolves.toBe(false);
    // Heuristic-only answers stay unverified (false), never "confirmed".
    expect(getToolSupportVerification('http://localhost:11434', 'tinyllama')).toBe(false);
  });

  it('keys the show cache by normalised endpoint and expires stale facts', async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi.fn(
        async () => new Response(JSON.stringify({ capabilities: ['tools'] }), { status: 200 }),
      ) as unknown as typeof fetch;

      await ensureOllamaToolSupport('http://localhost:11434/', 'llama3.1', fetchImpl);
      await ensureOllamaToolSupport('http://localhost:11434', 'llama3.1', fetchImpl);
      expect(fetchImpl).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(OLLAMA_SHOW_CACHE_TTL_MS + 1);
      await ensureOllamaToolSupport('http://localhost:11434', 'llama3.1', fetchImpl);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('decodeOllamaShowFacts', () => {
  it('decodes only explicit daemon limits, capabilities and model identity', () => {
    const facts = decodeOllamaShowFacts({
      capabilities: ['completion', 'vision', 'thinking', 'tools', 'embedding'],
      model_info: {
        'llama.context_length': 32_768,
        'llama.output_length': 4_096,
        'llama.embedding_length': 768,
      },
      digest: 'sha256:abc123',
      revision: 'revision-2',
    });

    expect(facts).toMatchObject({
      contextWindow: 32_768,
      maxOutput: 4_096,
      embeddingDimension: 768,
      digest: 'sha256:abc123',
      revision: 'revision-2',
      supportsVision: true,
      supportsThinking: true,
      supportsTools: true,
    });
  });

  it('leaves absent facts unknown instead of deriving them from a model name', () => {
    expect(decodeOllamaShowFacts({})).toMatchObject({
      contextWindow: null,
      maxOutput: null,
      embeddingDimension: null,
      digest: null,
      revision: null,
      supportsVision: null,
      supportsThinking: null,
      supportsTools: null,
    });
  });
});
