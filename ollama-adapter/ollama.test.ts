import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { toOllamaMessages, createOllamaProvider, listOllamaModels } from './ollama';
import { setCachedToolSupport, clearToolSupportCache } from './promptTools';
import type { Message, ProviderModel, StreamChunk, ToolDefinition } from './shared-types';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Ollama NDJSON streaming', () => {
  it('emits assistant text, usage and completion from its native response format', async () => {
    const response = [
      JSON.stringify({ message: { role: 'assistant', content: 'LOCAL' }, done: false }),
      JSON.stringify({ message: { role: 'assistant', content: ' MODEL READY' }, done: false }),
      JSON.stringify({
        message: { role: 'assistant', content: '' },
        done: true,
        done_reason: 'stop',
        prompt_eval_count: 12,
        eval_count: 4,
      }),
    ].join('\n');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(response, {
          status: 200,
          headers: { 'Content-Type': 'application/x-ndjson' },
        }),
      ),
    );
    const provider = createOllamaProvider();
    const events: StreamChunk[] = [];

    for await (const event of provider.stream({
      model: 'granite4.1:3b',
      messages: [{ role: 'user', content: 'Reply with a short confirmation.' }],
    })) {
      events.push(event);
    }

    expect(
      events
        .filter((event) => event.type === 'text')
        .map((event) => (event.type === 'text' ? event.delta : ''))
        .join(''),
    ).toBe('LOCAL MODEL READY');
    expect(events.find((event) => event.type === 'usage')).toMatchObject({
      usage: { inputTokens: 12, outputTokens: 4 },
    });
    expect(events.at(-1)).toMatchObject({ type: 'done', stopReason: 'end_turn' });
  });
  it.each([
    ['provider error', '{"error":"runner failed"}', 'runner failed'],
    ['premature EOF', '', 'Ollama stream ended before completion'],
  ])('reports %s after partial text', async (_scenario, tail, message) => {
    const body = ['{"message":{"content":"partial"},"done":false}', tail].join('\n');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)));
    const events: StreamChunk[] = [];
    for await (const event of createOllamaProvider().stream({
      model: 'granite4.1:3b',
      messages: [{ role: 'user', content: 'Reply.' }],
    })) {
      events.push(event);
    }
    expect(events).toEqual([
      { type: 'text', delta: 'partial' },
      { type: 'error', error: { message, retryable: false } },
      { type: 'done', stopReason: 'error' },
    ]);
  });
});

describe('ollama.toOllamaMessages — image tool results', () => {
  it('omits the images field entirely when there are no images', () => {
    const messages: Message[] = [{ role: 'tool', content: 'ok', toolCallId: 'call_1' }];
    const out = toOllamaMessages(messages);
    expect(out).toEqual([{ role: 'tool', content: 'ok' }]);
    expect(out[0].images).toBeUndefined();
  });

  it('attaches raw base64 image data directly on the tool message', () => {
    const messages: Message[] = [
      {
        role: 'tool',
        content: 'Captured a 100x100 PNG',
        toolCallId: 'call_1',
        images: [{ mimeType: 'image/png', data: 'QUJD' }],
      },
    ];
    const out = toOllamaMessages(messages);
    expect(out).toEqual([{ role: 'tool', content: 'Captured a 100x100 PNG', images: ['QUJD'] }]);
  });
});

describe('ollama prompt-based tool fallback (ADR-0206)', () => {
  it('forwards the confirmed keep_alive directive to the chat request', () => {
    clearToolSupportCache();
    const provider = createOllamaProvider();
    const req = provider.buildRequest({
      model: 'llama3.1',
      messages: [{ role: 'user', content: 'hi' }],
      providerOptions: { keep_alive: '5m' },
    });
    const body = JSON.parse(req.body) as { keep_alive?: string };
    expect(body.keep_alive).toBe('5m');
  });

  const tools: ToolDefinition[] = [
    {
      name: 'read_file',
      description: 'Read a file',
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
    },
  ];

  it('omits native tools and appends prompt instructions for non-native models', () => {
    clearToolSupportCache();
    setCachedToolSupport('http://localhost:11434', 'tinyllama', false);
    const provider = createOllamaProvider({
      models: [
        {
          id: 'tinyllama',
          displayName: 'TinyLlama',
          contextWindow: 2048,
          maxOutput: 512,
          supportsTools: true,
          supportsImages: false,
          supportsThinking: false,
          supportsPromptCache: false,
          supportsJsonMode: false,
        },
      ],
    });
    const req = provider.buildRequest({
      model: 'tinyllama',
      messages: [{ role: 'user', content: 'hi' }],
      system: 'You are helpful.',
      tools,
    });
    const body = JSON.parse(req.body) as {
      tools?: unknown;
      messages: { role: string; content: string }[];
    };
    expect(body.tools).toBeUndefined();
    const system = body.messages.find((m) => m.role === 'system');
    expect(system?.content).toContain('```tool_call');
    expect(system?.content).toContain('read_file');
  });

  it('parses prompt tool fences into tool_use chunks on done', () => {
    clearToolSupportCache();
    setCachedToolSupport('http://localhost:11434', 'tinyllama', false);
    const provider = createOllamaProvider({
      models: [
        {
          id: 'tinyllama',
          displayName: 'TinyLlama',
          contextWindow: 2048,
          maxOutput: 512,
          supportsTools: true,
          supportsImages: false,
          supportsThinking: false,
          supportsPromptCache: false,
          supportsJsonMode: false,
        },
      ],
    });
    provider.buildRequest({
      model: 'tinyllama',
      messages: [{ role: 'user', content: 'hi' }],
      tools,
    });
    const mid = provider.parseChunks(
      JSON.stringify({
        message: {
          content: '```tool_call\n{"name":"read_file","arguments":{"path":"a.ts"}}\n```',
        },
        done: false,
      }),
    );
    expect(mid).toEqual([]);
    const end = provider.parseChunks(
      JSON.stringify({
        message: { content: '' },
        done: true,
        done_reason: 'stop',
        prompt_eval_count: 10,
        eval_count: 5,
      }),
    );
    expect(end.some((c) => c.type === 'tool_use_start' && c.name === 'read_file')).toBe(true);
    expect(end.some((c) => c.type === 'done' && c.stopReason === 'tool_use')).toBe(true);
  });
});

describe('ollama num_ctx + advanced options (ADR-0259)', () => {
  const model = {
    id: 'qwen2.5-coder',
    displayName: 'Qwen 2.5 Coder',
    contextWindow: 131_072,
    maxOutput: 8_192,
    supportsTools: true,
    supportsImages: false,
    supportsThinking: false,
    supportsPromptCache: false,
    supportsJsonMode: false,
  };

  function bodyOf(providerOptions?: Record<string, unknown>) {
    const provider = createOllamaProvider({ models: [model] });
    const req = provider.buildRequest({
      model: 'qwen2.5-coder',
      messages: [{ role: 'user', content: 'hi' }],
      ...(providerOptions !== undefined ? { providerOptions } : {}),
    });
    return JSON.parse(req.body) as Record<string, unknown>;
  }

  it('sizes num_ctx to the request while respecting the catalogue maximum', () => {
    const provider = createOllamaProvider({ models: [model] });
    const req = provider.buildRequest({
      model: 'qwen2.5-coder',
      messages: [{ role: 'user', content: 'a'.repeat(18_000) }],
    });
    const body = JSON.parse(req.body) as { options: Record<string, unknown> };
    expect(body.options.num_ctx).toBeGreaterThan(12_000);
    expect(body.options.num_ctx).toBeLessThan(131_072);
  });

  it('retains a useful minimum context for short prompts', () => {
    const body = bodyOf();
    expect((body.options as Record<string, unknown>).num_ctx).toBeGreaterThanOrEqual(4_096);
  });

  it('honours a host-pinned num_ctx override', () => {
    const body = bodyOf({ mitonOllamaNumCtx: 16_384 });
    expect((body.options as Record<string, unknown>).num_ctx).toBe(16_384);
  });

  it('forwards advanced Ollama options verbatim', () => {
    const body = bodyOf({
      mitonOllamaOptions: { num_gpu: 99, num_parallel: 4, kv_cache_type: 'q8_0' },
    });
    const options = body.options as Record<string, unknown>;
    expect(options.num_gpu).toBe(99);
    expect(options.num_parallel).toBe(4);
    expect(options.kv_cache_type).toBe('q8_0');
  });

  it('omits num_ctx when the daemon context is unknown', () => {
    const provider = createOllamaProvider({
      models: [{ ...model, contextWindow: 0 }],
    });
    const req = provider.buildRequest({
      model: model.id,
      messages: [{ role: 'user', content: 'hi' }],
    });
    const body = JSON.parse(req.body) as { options?: Record<string, unknown> };
    expect(body.options?.num_ctx).toBeUndefined();
  });
});

describe('listOllamaModels daemon facts', () => {
  beforeEach(() => {
    clearToolSupportCache();
  });

  const catalogueModel: ProviderModel = {
    id: 'catalogue:latest',
    displayName: 'Catalogue display name',
    contextWindow: 16_384,
    maxOutput: 2_048,
    supportsTools: true,
    toolSupportVerified: true,
    supportsImages: false,
    supportsThinking: false,
    supportsPromptCache: true,
    supportsJsonMode: true,
  };

  function discoveryFetch(show: unknown): typeof fetch {
    return vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/api/tags')) {
        return new Response(JSON.stringify({ models: [{ name: 'catalogue:latest' }] }), {
          status: 200,
        });
      }
      if (url.endsWith('/api/show')) {
        return new Response(JSON.stringify(show), { status: 200 });
      }
      throw new Error(`Unexpected Ollama URL: ${url}`);
    }) as unknown as typeof fetch;
  }

  it('decodes context, output, capabilities, dimensions and digest from a remote daemon', async () => {
    const fetchImpl = discoveryFetch({
      capabilities: ['completion', 'tools', 'vision', 'thinking', 'embedding'],
      model_info: {
        'llama.context_length': 65_536,
        'llama.output_length': 4_096,
        'llama.embedding_length': 768,
      },
      digest: 'sha256:abc123',
      revision: 'revision-7',
    });

    const models = await listOllamaModels('http://gpu.internal:11434/', undefined, fetchImpl);

    expect(models?.[0]).toMatchObject({
      id: 'catalogue:latest',
      contextWindow: 65_536,
      maxOutput: 4_096,
      supportsTools: true,
      toolSupportVerified: true,
      supportsImages: true,
      supportsThinking: true,
      digest: 'sha256:abc123',
      revision: 'revision-7',
      embeddingDimension: 768,
      contextWindowKnown: true,
      maxOutputKnown: true,
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      'http://gpu.internal:11434/api/show',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('does not invent limits or vision when show metadata is missing', async () => {
    const models = await listOllamaModels('http://localhost:11434', undefined, discoveryFetch({}));

    expect(models?.[0]).toMatchObject({
      contextWindow: 0,
      maxOutput: 0,
      supportsTools: true,
      toolSupportVerified: false,
      supportsImages: false,
      supportsThinking: false,
      contextWindowKnown: false,
      maxOutputKnown: false,
    });
  });

  it('does not infer vision from a model name', async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/api/tags')) {
        return new Response(JSON.stringify({ models: [{ name: 'llava:latest' }] }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ capabilities: ['completion'] }), { status: 200 });
    }) as unknown as typeof fetch;

    const models = await listOllamaModels('http://localhost:11434', undefined, fetchImpl);
    expect(models?.[0]?.supportsImages).toBe(false);
  });

  it('separates loopback weights from a cloud tag and a LAN daemon', async () => {
    const fetchImpl: typeof fetch = async (input, init) => {
      expect(init?.redirect).toBe('error');
      if (String(input).endsWith('/api/tags')) {
        return Response.json({
          models: ['local', 'forwarded', 'unproven'].map((name) => ({
            name,
            size: 32,
            details: { format: 'gguf' },
          })),
        });
      }
      if (init?.body === JSON.stringify({ name: 'unproven' })) {
        return new Response(null, { status: 404 });
      }
      return Response.json({
        capabilities: ['completion'],
        ...(init?.body === JSON.stringify({ name: 'forwarded' })
          ? { remote_model: 'synthetic-cloud' }
          : {}),
      });
    };
    const loopback = await listOllamaModels('http://127.0.0.1:11434', undefined, fetchImpl);
    expect(loopback?.map(({ id, onDevice }) => ({ id, onDevice }))).toEqual([
      { id: 'local', onDevice: true },
      { id: 'forwarded', onDevice: false },
      { id: 'unproven', onDevice: false },
    ]);
    const lan = await listOllamaModels('http://192.168.0.2:11434', undefined, fetchImpl);
    expect(lan?.every((model) => model.onDevice === false)).toBe(true);
  });

  it('merges an exact catalogue row while daemon capabilities remain authoritative', async () => {
    const models = await listOllamaModels(
      'http://localhost:11434',
      undefined,
      discoveryFetch({ capabilities: ['vision'], digest: 'sha256:abc123' }),
      [catalogueModel],
    );

    expect(models?.[0]).toMatchObject({
      displayName: 'Catalogue display name',
      contextWindow: 16_384,
      maxOutput: 2_048,
      supportsTools: true,
      toolSupportVerified: true,
      supportsImages: true,
      supportsPromptCache: true,
      supportsJsonMode: true,
    });
  });
});
