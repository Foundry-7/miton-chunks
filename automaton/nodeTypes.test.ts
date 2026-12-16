import { describe, it, expect } from 'vitest';
import { createDefaultNodeTypes, NodeTypeRegistry } from './nodeTypes';
import type { NodeHandlerContext, NodeOutput, WorkflowGraph, WorkflowNode } from './schema';

function makeContext(outputs: Record<string, unknown> = {}): NodeHandlerContext {
  const map = new Map<string, NodeOutput>();
  for (const [id, value] of Object.entries(outputs)) {
    map.set(id, { value, status: 'ok' });
  }
  return {
    outputs: map,
    node: {
      id: 'test',
      kind: 'input',
      label: 'test',
      position: { x: 0, y: 0 },
      config: { name: 'x', type: 'text' },
    },
    runId: 'test-run',
    interpolate: (t: string) => t,
  };
}

describe('createDefaultNodeTypes', () => {
  it('should register all 18 node kinds', () => {
    const registry = createDefaultNodeTypes();
    expect(registry.has('trigger')).toBe(true);
    expect(registry.has('input')).toBe(true);
    expect(registry.has('llm')).toBe(true);
    expect(registry.has('tool')).toBe(true);
    expect(registry.has('branch')).toBe(true);
    expect(registry.has('loop')).toBe(true);
    expect(registry.has('merge')).toBe(true);
    expect(registry.has('code')).toBe(true);
    expect(registry.has('subagent')).toBe(true);
    expect(registry.has('output')).toBe(true);
    expect(registry.has('http')).toBe(true);
    expect(registry.has('rss')).toBe(true);
    expect(registry.has('email')).toBe(true);
    expect(registry.has('fs-watch')).toBe(true);
    expect(registry.has('git-event')).toBe(true);
    expect(registry.has('approval')).toBe(true);
    expect(registry.has('moirai_advance')).toBe(true);
    expect(registry.has('memory_write')).toBe(true);
    expect(registry.all()).toHaveLength(18);
  });

  it('should return undefined for unregistered kinds', () => {
    const registry = new NodeTypeRegistry();
    expect(registry.get('input')).toBeUndefined();
  });

  it('keeps the LLM editor catalogue-driven instead of suggesting a stale route', () => {
    const llm = createDefaultNodeTypes().get('llm');
    expect(llm?.configFields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'providerId',
          placeholder: 'provider id from the current catalogue',
        }),
        expect.objectContaining({
          key: 'modelId',
          placeholder: 'model id from the current catalogue',
        }),
      ]),
    );
  });
});

describe('trigger handler', () => {
  it('defaults to a manual trigger', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('trigger')!;
    const ctx = makeContext();
    const node: WorkflowNode = {
      id: 't1',
      kind: 'trigger',
      label: 'Trigger',
      position: { x: 0, y: 0 },
      config: { schedule: '0 9 * * 1-5' },
    };
    const result = await def.handler(node, ctx);
    expect(result.output).toHaveProperty('triggered', true);
    expect(result.output).toHaveProperty('at');
    expect(result.output).toHaveProperty('kind', 'manual');
  });

  it.each(['scheduled', 'webhook'] as const)('preserves a %s trigger', async (triggerKind) => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('trigger')!;
    const node: WorkflowNode = {
      id: 't1',
      kind: 'trigger',
      label: 'Trigger',
      position: { x: 0, y: 0 },
      config: { triggerKind, schedule: '0 9 * * 1-5' },
    };

    const result = await def.handler(node, makeContext());

    expect(result.output).toHaveProperty('triggered', true);
    expect(result.output).toHaveProperty('kind', triggerKind);
  });
});

describe('input handler', () => {
  it('should return the default value', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('input')!;
    const ctx = makeContext();
    const node: WorkflowNode = {
      id: 'in1',
      kind: 'input',
      label: 'Input',
      position: { x: 0, y: 0 },
      config: { name: 'myVar', type: 'text', defaultValue: 'hello' },
    };
    const result = await def.handler(node, ctx);
    expect(result.output).toEqual({ value: 'hello', name: 'myVar' });
  });

  it('should return empty string when no default', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('input')!;
    const ctx = makeContext();
    const node: WorkflowNode = {
      id: 'in1',
      kind: 'input',
      label: 'Input',
      position: { x: 0, y: 0 },
      config: { name: 'x', type: 'text' },
    };
    const result = await def.handler(node, ctx);
    expect(result.output).toEqual({ value: '', name: 'x' });
  });
});

describe('branch handler', () => {
  it('should evaluate == to true', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('branch')!;
    const outputs = new Map<string, NodeOutput>();
    outputs.set('n1', { value: { status: 'active' }, status: 'ok' });
    const ctx: NodeHandlerContext = {
      outputs,
      node: {
        id: 'br',
        kind: 'branch',
        label: 'br',
        position: { x: 0, y: 0 },
        config: { expression: '$n1.status == "active"' },
      },
      runId: 'r1',
      interpolate: (t: string) => t,
    };
    const result = await def.handler(ctx.node, ctx);
    expect(result.output).toEqual({ result: true });
  });

  it('should evaluate == to false', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('branch')!;
    const outputs = new Map<string, NodeOutput>();
    outputs.set('n1', { value: { status: 'inactive' }, status: 'ok' });
    const ctx: NodeHandlerContext = {
      outputs,
      node: {
        id: 'br',
        kind: 'branch',
        label: 'br',
        position: { x: 0, y: 0 },
        config: { expression: '$n1.status == "active"' },
      },
      runId: 'r1',
      interpolate: (t: string) => t,
    };
    const result = await def.handler(ctx.node, ctx);
    expect(result.output).toEqual({ result: false });
  });

  it('should evaluate exists', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('branch')!;
    const outputs = new Map<string, NodeOutput>();
    outputs.set('n1', { value: { name: 'Alice' }, status: 'ok' });
    const ctx: NodeHandlerContext = {
      outputs,
      node: {
        id: 'br',
        kind: 'branch',
        label: 'br',
        position: { x: 0, y: 0 },
        config: { expression: '$n1.name exists' },
      },
      runId: 'r1',
      interpolate: (t: string) => t,
    };
    const result = await def.handler(ctx.node, ctx);
    expect(result.output).toEqual({ result: true });
  });
});

describe('merge handler', () => {
  it("should merge with 'first' strategy", async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('merge')!;
    const outputs = new Map<string, NodeOutput>();
    outputs.set('a', { value: 'first', status: 'ok' });
    outputs.set('b', { value: 'second', status: 'ok' });
    const ctx: NodeHandlerContext = {
      outputs,
      node: {
        id: 'mg',
        kind: 'merge',
        label: 'mg',
        position: { x: 0, y: 0 },
        config: { strategy: 'first' },
      },
      runId: 'r1',
      interpolate: (t: string) => t,
    };
    const result = await def.handler(ctx.node, ctx);
    expect(result.output).toBe('first');
  });

  it("should merge with 'all' strategy", async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('merge')!;
    const outputs = new Map<string, NodeOutput>();
    outputs.set('a', { value: 1, status: 'ok' });
    outputs.set('b', { value: 2, status: 'ok' });
    const ctx: NodeHandlerContext = {
      outputs,
      node: {
        id: 'mg',
        kind: 'merge',
        label: 'mg',
        position: { x: 0, y: 0 },
        config: { strategy: 'all' },
      },
      runId: 'r1',
      interpolate: (t: string) => t,
    };
    const result = await def.handler(ctx.node, ctx);
    expect(result.output).toEqual([1, 2]);
  });

  it('uses only directly connected inputs for a graph merge', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('merge')!;
    const mergeNode: WorkflowNode = {
      id: 'merge',
      kind: 'merge',
      label: 'Merge',
      position: { x: 2, y: 0 },
      config: { strategy: 'all' },
    };
    const outputs = new Map<string, NodeOutput>([
      ['trigger', { value: { triggered: true }, status: 'ok' }],
      ['left', { value: 1, status: 'ok' }],
      ['right', { value: 2, status: 'ok' }],
    ]);
    const ctx: NodeHandlerContext = {
      outputs,
      node: mergeNode,
      runId: 'r1',
      interpolate: (t: string) => t,
      graph: {
        version: 2,
        name: 'Parallel inputs',
        nodes: [
          {
            id: 'trigger',
            kind: 'trigger',
            label: 'Start',
            position: { x: 0, y: 0 },
            config: { triggerKind: 'manual' },
          },
          {
            id: 'left',
            kind: 'input',
            label: 'Left input',
            position: { x: 1, y: 0 },
            config: { name: 'left', type: 'number' },
          },
          {
            id: 'right',
            kind: 'input',
            label: 'Right input',
            position: { x: 1, y: 1 },
            config: { name: 'right', type: 'number' },
          },
          mergeNode,
        ],
        edges: [
          { id: 'start-left', source: 'trigger', target: 'left' },
          { id: 'start-right', source: 'trigger', target: 'right' },
          { id: 'left-merge', source: 'left', target: 'merge' },
          { id: 'right-merge', source: 'right', target: 'merge' },
        ],
      },
    };

    const result = await def.handler(ctx.node, ctx);

    expect(result.output).toEqual([1, 2]);
  });

  it("should merge with 'concat' strategy", async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('merge')!;
    const outputs = new Map<string, NodeOutput>();
    outputs.set('a', { value: [1, 2], status: 'ok' });
    outputs.set('b', { value: [3], status: 'ok' });
    const ctx: NodeHandlerContext = {
      outputs,
      node: {
        id: 'mg',
        kind: 'merge',
        label: 'mg',
        position: { x: 0, y: 0 },
        config: { strategy: 'concat' },
      },
      runId: 'r1',
      interpolate: (t: string) => t,
    };
    const result = await def.handler(ctx.node, ctx);
    expect(result.output).toEqual([1, 2, 3]);
  });
});

describe('output handler', () => {
  it('should format as text', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('output')!;
    const outputs = new Map<string, NodeOutput>();
    outputs.set('n1', { value: 'hello', status: 'ok' });
    const ctx: NodeHandlerContext = {
      outputs,
      node: {
        id: 'out',
        kind: 'output',
        label: 'out',
        position: { x: 0, y: 0 },
        config: { format: 'text' },
      },
      runId: 'r1',
      interpolate: (t: string) => t,
    };
    const result = await def.handler(ctx.node, ctx);
    expect(result.output).toBe('hello');
  });

  it('should format as JSON', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('output')!;
    const outputs = new Map<string, NodeOutput>();
    outputs.set('n1', { value: { a: 1 }, status: 'ok' });
    const ctx: NodeHandlerContext = {
      outputs,
      node: {
        id: 'out',
        kind: 'output',
        label: 'out',
        position: { x: 0, y: 0 },
        config: { format: 'json' },
      },
      runId: 'r1',
      interpolate: (t: string) => t,
    };
    const result = await def.handler(ctx.node, ctx);
    expect(result.output).toBe(JSON.stringify({ a: 1 }, null, 2));
  });

  it('uses only directly connected inputs for the final result', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('output')!;
    const commandOutput = 'Found 3 updates';
    const outputs = new Map<string, NodeOutput>([
      ['trigger', { value: { triggered: true }, status: 'ok' }],
      ['scan', { value: commandOutput, status: 'ok' }],
    ]);
    const outputNode: WorkflowNode = {
      id: 'result',
      kind: 'output',
      label: 'Result',
      position: { x: 2, y: 0 },
      config: { format: 'text' },
    };
    const graph: WorkflowGraph = {
      version: 2,
      name: 'Dependency scan',
      nodes: [
        {
          id: 'trigger',
          kind: 'trigger',
          label: 'Start',
          position: { x: 0, y: 0 },
          config: { triggerKind: 'manual' },
        },
        {
          id: 'scan',
          kind: 'tool',
          label: 'Scan dependencies',
          position: { x: 1, y: 0 },
          config: { toolName: 'scan', inputTemplate: '' },
        },
        outputNode,
      ],
      edges: [
        { id: 'start-scan', source: 'trigger', target: 'scan' },
        { id: 'scan-result', source: 'scan', target: 'result' },
      ],
    };
    const ctx: NodeHandlerContext = {
      outputs,
      node: outputNode,
      runId: 'r1',
      interpolate: (t: string) => t,
      graph,
    };

    const result = await def.handler(ctx.node, ctx);

    expect(result.output).toBe(commandOutput);
  });

  it('renders an object input as readable JSON in text mode', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('output')!;
    const objectOutput = { packages: 3, status: 'review' };
    const outputs = new Map<string, NodeOutput>([['scan', { value: objectOutput, status: 'ok' }]]);
    const outputNode: WorkflowNode = {
      id: 'result',
      kind: 'output',
      label: 'Result',
      position: { x: 1, y: 0 },
      config: { format: 'text' },
    };
    const ctx: NodeHandlerContext = {
      outputs,
      node: outputNode,
      runId: 'r1',
      interpolate: (t: string) => t,
      graph: {
        version: 2,
        name: 'Dependency scan',
        nodes: [
          {
            id: 'scan',
            kind: 'tool',
            label: 'Scan dependencies',
            position: { x: 0, y: 0 },
            config: { toolName: 'scan', inputTemplate: '' },
          },
          outputNode,
        ],
        edges: [{ id: 'scan-result', source: 'scan', target: 'result' }],
      },
    };

    const result = await def.handler(ctx.node, ctx);

    expect(result.output).toBe(JSON.stringify(objectOutput, null, 2));
  });
});

describe('stub handlers', () => {
  it('should throw not-implemented for llm', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('llm')!;
    const node: WorkflowNode = {
      id: 'x',
      kind: 'llm',
      label: 'x',
      position: { x: 0, y: 0 },
      config: { providerId: 'a', modelId: 'b', prompt: 'c' },
    };
    await expect(def.handler(node, makeContext())).rejects.toThrow('requires a real handler');
  });

  it('should throw not-implemented for tool', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('tool')!;
    const node: WorkflowNode = {
      id: 'x',
      kind: 'tool',
      label: 'x',
      position: { x: 0, y: 0 },
      config: { toolName: 'bash', inputTemplate: '{}' },
    };
    await expect(def.handler(node, makeContext())).rejects.toThrow('requires a real handler');
  });

  it('should throw not-implemented for loop', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('loop')!;
    const node: WorkflowNode = {
      id: 'x',
      kind: 'loop',
      label: 'x',
      position: { x: 0, y: 0 },
      config: { condition: 'true', maxIterations: 5 },
    };
    await expect(def.handler(node, makeContext())).rejects.toThrow('requires a real handler');
  });

  it('should throw not-implemented for code', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('code')!;
    const node: WorkflowNode = {
      id: 'x',
      kind: 'code',
      label: 'x',
      position: { x: 0, y: 0 },
      config: { language: 'js', source: 'return 1' },
    };
    await expect(def.handler(node, makeContext())).rejects.toThrow('requires a real handler');
  });

  it('should throw not-implemented for subagent', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('subagent')!;
    const node: WorkflowNode = {
      id: 'x',
      kind: 'subagent',
      label: 'x',
      position: { x: 0, y: 0 },
      config: { subagentName: 'explorer', taskTemplate: 'do' },
    };
    await expect(def.handler(node, makeContext())).rejects.toThrow('requires a real handler');
  });
});

describe('http handler', () => {
  it('should return http request metadata', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('http')!;
    const ctx = makeContext();
    const node: WorkflowNode = {
      id: 'h1',
      kind: 'http',
      label: 'Fetch API',
      position: { x: 0, y: 0 },
      config: { method: 'GET', url: 'https://api.example.com/data' },
    };
    const result = await def.handler(node, ctx);
    expect(result.output).toHaveProperty('http', true);
    expect(result.output).toHaveProperty('method', 'GET');
    expect(result.output).toHaveProperty('url', 'https://api.example.com/data');
    expect(result.output).toHaveProperty('timeoutSecs', 30);
  });

  it('should interpolate URL from upstream outputs', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('http')!;
    const outputs = new Map<string, NodeOutput>();
    outputs.set('n1', { value: { host: 'api.test.com' }, status: 'ok' });
    const ctx: NodeHandlerContext = {
      outputs,
      node: {
        id: 'h1',
        kind: 'http',
        label: 'HTTP',
        position: { x: 0, y: 0 },
        config: { method: 'POST', url: 'https://$n1.host/endpoint', body: '{"key": "val"}' },
      },
      runId: 'r1',
      interpolate: (t: string) => t.replace(/\$n1\.host/g, 'api.test.com'),
    };
    const result = await def.handler(ctx.node, ctx);
    expect(result.output).toHaveProperty('url', 'https://api.test.com/endpoint');
    expect(result.output).toHaveProperty('body', '{"key": "val"}');
  });
});

describe('rss handler', () => {
  it('should return rss request metadata', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('rss')!;
    const ctx = makeContext();
    const node: WorkflowNode = {
      id: 'r1',
      kind: 'rss',
      label: 'RSS',
      position: { x: 0, y: 0 },
      config: { url: 'https://example.com/feed.xml', maxItems: 5 },
    };
    const result = await def.handler(node, ctx);
    expect(result.output).toHaveProperty('rss', true);
    expect(result.output).toHaveProperty('url', 'https://example.com/feed.xml');
    expect(result.output).toHaveProperty('maxItems', 5);
  });
});

describe('email handler', () => {
  it('should return email metadata with interpolated fields', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('email')!;
    const ctx = makeContext();
    const node: WorkflowNode = {
      id: 'e1',
      kind: 'email',
      label: 'Email',
      position: { x: 0, y: 0 },
      config: { to: 'user@example.com', subject: 'Alert', body: 'Something happened' },
    };
    const result = await def.handler(node, ctx);
    expect(result.output).toHaveProperty('email', true);
    expect(result.output).toHaveProperty('to', 'user@example.com');
    expect(result.output).toHaveProperty('subject', 'Alert');
    expect(result.output).toHaveProperty('body', 'Something happened');
    expect(result.output).toHaveProperty('contentType', 'text');
  });
});

describe('fs-watch handler', () => {
  it('should return fs-watch trigger metadata', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('fs-watch')!;
    const ctx = makeContext();
    const node: WorkflowNode = {
      id: 'fw1',
      kind: 'fs-watch',
      label: 'Watch',
      position: { x: 0, y: 0 },
      config: { path: './src', events: ['create', 'modify'] },
    };
    const result = await def.handler(node, ctx);
    expect(result.output).toHaveProperty('fsWatch', true);
    expect(result.output).toHaveProperty('triggered', true);
    expect(result.output).toHaveProperty('at');
  });
});

describe('git-event handler', () => {
  it('should return git-event trigger metadata', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('git-event')!;
    const ctx = makeContext();
    const node: WorkflowNode = {
      id: 'ge1',
      kind: 'git-event',
      label: 'Git',
      position: { x: 0, y: 0 },
      config: { eventTypes: ['push', 'pull_request'] },
    };
    const result = await def.handler(node, ctx);
    expect(result.output).toHaveProperty('gitEvent', true);
    expect(result.output).toHaveProperty('triggered', true);
  });
});

describe('approval handler', () => {
  it('should return approval metadata', async () => {
    const registry = createDefaultNodeTypes();
    const def = registry.get('approval')!;
    const ctx = makeContext();
    const node: WorkflowNode = {
      id: 'a1',
      kind: 'approval',
      label: 'Approve',
      position: { x: 0, y: 0 },
      config: { prompt: 'Deploy to production?', defaultAction: 'reject', timeoutSecs: 60 },
    };
    const result = await def.handler(node, ctx);
    expect(result.output).toHaveProperty('approval', true);
    expect(result.output).toHaveProperty('prompt', 'Deploy to production?');
    expect(result.output).toHaveProperty('defaultAction', 'reject');
    expect(result.output).toHaveProperty('timeoutSecs', 60);
  });
});

describe('stubHandler dry-run contract (R-AUT-04)', () => {
  it('returns dryRun marker metadata for every stub node kind when ctx.dryRun is true', async () => {
    const registry = createDefaultNodeTypes();
    const stubKinds = [
      'llm',
      'tool',
      'loop',
      'code',
      'subagent',
      'moirai_advance',
      'memory_write',
    ] as const;

    for (const kind of stubKinds) {
      const def = registry.get(kind)!;
      const node: WorkflowNode = {
        id: `dry-${kind}`,
        kind,
        label: kind,
        position: { x: 0, y: 0 },
        config: { sample: true } as never,
      };
      const ctx: NodeHandlerContext = {
        ...makeContext(),
        node,
        dryRun: true,
      };
      const result = await def.handler(node, ctx);
      expect(result.output).toMatchObject({
        dryRun: true,
        kind,
        nodeId: `dry-${kind}`,
      });
    }
  });
});
