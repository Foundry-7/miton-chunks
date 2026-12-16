import { describe, it, expect, beforeEach } from 'vitest';
import { executeGraphCollect } from './executor';
import { createDefaultNodeTypes, NodeTypeRegistry } from './nodeTypes';
import type { WorkflowGraph, WorkflowNode, WorkflowEdge, GraphEvent, NodeOutput } from './schema';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeNode(
  id: string,
  kind: WorkflowNode['kind'],
  config: WorkflowNode['config'],
  label?: string,
): WorkflowNode {
  return {
    id,
    kind,
    label: label ?? id,
    position: { x: 0, y: 0 },
    config,
  } as WorkflowNode;
}

function makeEdge(id: string, source: string, target: string, sourceHandle?: string): WorkflowEdge {
  return { id, source, target, sourceHandle };
}

function makeGraph(nodes: WorkflowNode[], edges: WorkflowEdge[], name = 'test'): WorkflowGraph {
  return { version: 2, name, nodes, edges };
}

function eventTypes(events: GraphEvent[]): string[] {
  return events.map((e) => e.type);
}

function graphFinishedStatus(events: GraphEvent[]): string | undefined {
  const finish = events.find((e) => e.type === 'graph-finished') as Extract<
    GraphEvent,
    { type: 'graph-finished' }
  >;
  return finish?.status;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('executeGraphCollect', () => {
  let registry: ReturnType<typeof createDefaultNodeTypes>;

  beforeEach(() => {
    registry = createDefaultNodeTypes();
  });

  it('should return a graph-finished event for an empty graph', async () => {
    const graph = makeGraph([], []);
    const events = await executeGraphCollect(graph, { registry });
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('graph-finished');
    expect(graphFinishedStatus(events)).toBe('ok');
  });

  it('should execute a single input node', async () => {
    const nodes = [makeNode('in', 'input', { name: 'x', type: 'text', defaultValue: 'hi' })];
    const graph = makeGraph(nodes, []);
    const events = await executeGraphCollect(graph, { registry });

    expect(eventTypes(events)).toEqual(['node-started', 'node-finished', 'graph-finished']);
    expect(graphFinishedStatus(events)).toBe('ok');
    const finished = events[1] as Extract<GraphEvent, { type: 'node-finished' }>;
    expect(finished.nodeId).toBe('in');
    expect(finished.status).toBe('ok');
    expect(finished.output).toEqual({ value: 'hi', name: 'x' });
  });

  it('should execute a linear chain: trigger -> input -> output', async () => {
    const nodes = [
      makeNode('t', 'trigger', { schedule: '0 9 * * 1-5' }),
      makeNode('in', 'input', { name: 'msg', type: 'text', defaultValue: 'hello' }),
      makeNode('out', 'output', { format: 'text' }),
    ];
    const edges = [makeEdge('e1', 't', 'in'), makeEdge('e2', 'in', 'out')];
    const graph = makeGraph(nodes, edges);
    const events = await executeGraphCollect(graph, { registry });

    expect(graphFinishedStatus(events)).toBe('ok');
    const nodeFinished = events.filter((e) => e.type === 'node-finished') as Extract<
      GraphEvent,
      { type: 'node-finished' }
    >[];
    expect(nodeFinished.map((e) => e.nodeId)).toEqual(['t', 'in', 'out']);
  });

  it('should show only a connected tool result in the final text output', async () => {
    const stdout = 'Found 3 updates';
    const toolDefinition = registry.get('tool');
    if (!toolDefinition) throw new Error('tool node handler is not registered');
    registry.register({
      ...toolDefinition,
      handler: async () => ({ output: stdout }),
    });

    const graph = makeGraph(
      [
        makeNode('trigger', 'trigger', { triggerKind: 'manual' }, 'Start'),
        makeNode('scan', 'tool', { toolName: 'scan', inputTemplate: '' }, 'Scan dependencies'),
        makeNode('result', 'output', { format: 'text' }, 'Result'),
      ],
      [makeEdge('start-scan', 'trigger', 'scan'), makeEdge('scan-result', 'scan', 'result')],
      'Dependency scan',
    );

    const events = await executeGraphCollect(graph, { registry });
    const finalOutput = events.find(
      (event) => event.type === 'node-finished' && event.nodeId === 'result',
    );

    expect(finalOutput?.type).toBe('node-finished');
    if (finalOutput?.type === 'node-finished') {
      expect(finalOutput.output).toBe(stdout);
    }
  });

  it('should execute branch node with true handle', async () => {
    const nodes = [
      makeNode('in', 'input', { name: 'status', type: 'text', defaultValue: 'active' }),
      makeNode('br', 'branch', { expression: '$in.value == "active"' }),
      makeNode('outTrue', 'output', { format: 'text' }),
      makeNode('outFalse', 'output', { format: 'text' }),
    ];
    const edges = [
      makeEdge('e1', 'in', 'br'),
      makeEdge('e2', 'br', 'outTrue', 'true'),
      makeEdge('e3', 'br', 'outFalse', 'false'),
    ];
    const graph = makeGraph(nodes, edges);
    const events = await executeGraphCollect(graph, { registry });

    expect(graphFinishedStatus(events)).toBe('ok');
    const finished = events.filter((e) => e.type === 'node-finished') as Extract<
      GraphEvent,
      { type: 'node-finished' }
    >[];
    const branchEvent = finished.find((e) => e.nodeId === 'br');
    expect(branchEvent?.status).toBe('ok');
    expect(branchEvent?.output).toEqual({ result: true });
  });

  it('should propagate errors from stub handlers', async () => {
    const nodes = [
      makeNode('llm', 'llm', {
        providerId: 'anthropic',
        modelId: 'example/model-19',
        prompt: 'hello',
      }),
    ];
    const graph = makeGraph(nodes, []);
    const events = await executeGraphCollect(graph, { registry });

    expect(graphFinishedStatus(events)).toBe('error');
    const graphFinish = events.find((e) => e.type === 'graph-finished') as Extract<
      GraphEvent,
      { type: 'graph-finished' }
    >;
    expect(graphFinish.error).toContain('llm');
    expect(graphFinish.error).toContain('requires a real handler');
  });

  it('should detect and report cycle errors', async () => {
    const nodes = [
      makeNode('a', 'input', { name: 'x', type: 'text' }),
      makeNode('b', 'input', { name: 'y', type: 'text' }),
    ];
    const edges = [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'a')];
    const graph = makeGraph(nodes, edges);
    const events = await executeGraphCollect(graph, { registry });

    expect(graphFinishedStatus(events)).toBe('error');
    const graphFinish = events.find((e) => e.type === 'graph-finished') as Extract<
      GraphEvent,
      { type: 'graph-finished' }
    >;
    expect(graphFinish.error).toContain('Cycle detected');
  });

  it('should report validation errors for unknown node kinds', async () => {
    const graph: WorkflowGraph = {
      version: 2,
      name: 'test',
      nodes: [
        {
          id: 'x',
          kind: 'unknown' as 'input',
          label: 'x',
          position: { x: 0, y: 0 },
          config: { name: 'x', type: 'text' },
        },
      ],
      edges: [],
    };
    const events = await executeGraphCollect(graph, { registry });

    expect(graphFinishedStatus(events)).toBe('error');
    const graphFinish = events.find((e) => e.type === 'graph-finished') as Extract<
      GraphEvent,
      { type: 'graph-finished' }
    >;
    expect(graphFinish.error).toContain('Validation failed');
  });

  it('should use seedOutputs to provide initial values', async () => {
    const nodes = [makeNode('out', 'output', { format: 'text' })];
    const graph = makeGraph(nodes, []);
    const seedOutputs = new Map<string, NodeOutput>();
    seedOutputs.set('pre', { value: 'seeded', status: 'ok' });

    const events = await executeGraphCollect(graph, { registry, seedOutputs });
    expect(graphFinishedStatus(events)).toBe('ok');
  });

  it("should run merge node with 'all' strategy", async () => {
    const nodes = [
      makeNode('in1', 'input', { name: 'a', type: 'text', defaultValue: 'val1' }),
      makeNode('in2', 'input', { name: 'b', type: 'text', defaultValue: 'val2' }),
      makeNode('mg', 'merge', { strategy: 'all' }),
      makeNode('out', 'output', { format: 'json' }),
    ];
    const edges = [
      makeEdge('e1', 'in1', 'mg'),
      makeEdge('e2', 'in2', 'mg'),
      makeEdge('e3', 'mg', 'out'),
    ];
    const graph = makeGraph(nodes, edges);
    const events = await executeGraphCollect(graph, { registry });

    expect(graphFinishedStatus(events)).toBe('ok');
    const mergeFinished = (
      events.filter((e) => e.type === 'node-finished') as Extract<
        GraphEvent,
        { type: 'node-finished' }
      >[]
    ).find((e) => e.nodeId === 'mg');
    expect(mergeFinished?.status).toBe('ok');
  });

  it('should include a runId in all events', async () => {
    const nodes = [makeNode('in', 'input', { name: 'x', type: 'text', defaultValue: 'hi' })];
    const graph = makeGraph(nodes, []);
    const events = await executeGraphCollect(graph, { registry, runId: 'custom-run' });

    for (const event of events) {
      expect(event.runId).toBe('custom-run');
    }
  });
});

describe('retry policy', () => {
  const registry = createDefaultNodeTypes();

  it('should retry a failing node up to maxAttempts', async () => {
    let attempts = 0;
    registry.register({
      ...registry.get('input')!,
      handler: async (_node, _ctx) => {
        attempts++;
        if (attempts < 3) throw new Error('transient');
        return { output: { value: 'ok' } };
      },
    });

    const node = makeNode('n1', 'input', { name: 'x', type: 'text' });
    node.retry = { maxAttempts: 3, backoffMs: 10, backoffFactor: 1 };
    const graph = makeGraph([node], []);
    const events = await executeGraphCollect(graph, { registry });
    expect(graphFinishedStatus(events)).toBe('ok');
    expect(attempts).toBe(3);

    // Restore default handler
    registry.register({
      ...registry.get('input')!,
      handler: async (_node, _ctx) => ({ output: { value: '', name: 'x' } }),
    });
  });

  it('should fail after exhausting retries', async () => {
    registry.register({
      ...registry.get('input')!,
      handler: async () => {
        throw new Error('permanent');
      },
    });

    const node = makeNode('n1', 'input', { name: 'x', type: 'text' });
    node.retry = { maxAttempts: 2, backoffMs: 10, backoffFactor: 1 };
    const graph = makeGraph([node], []);
    const events = await executeGraphCollect(graph, { registry });
    expect(graphFinishedStatus(events)).toBe('error');

    // Restore default handler
    registry.register({
      ...registry.get('input')!,
      handler: async (_node, _ctx) => ({ output: { value: '', name: 'x' } }),
    });
  });

  it('should not retry a side-effecting node unless it is explicitly safe', async () => {
    let attempts = 0;
    registry.register({
      ...registry.get('tool')!,
      handler: async () => {
        attempts++;
        throw new Error('side effect failed');
      },
    });
    const node = makeNode('t1', 'tool', { toolName: 'x', inputTemplate: '{}' });
    node.retry = { maxAttempts: 3, backoffMs: 1 };
    const graph = makeGraph([node], []);

    await executeGraphCollect(graph, { registry });
    expect(attempts).toBe(1);

    attempts = 0;
    node.retry = { ...node.retry, idempotent: true };
    await executeGraphCollect(graph, { registry });
    expect(attempts).toBe(3);
  });

  it('should not retry a node marked idempotent: false, even with maxAttempts > 1', async () => {
    let attempts = 0;
    registry.register({
      ...registry.get('input')!,
      handler: async () => {
        attempts++;
        throw new Error('side-effecting failure');
      },
    });

    const node = makeNode('n1', 'input', { name: 'x', type: 'text' });
    // A side-effecting node (e.g. HTTP POST/email-send) opts out of
    // automatic retry via idempotent: false, even though maxAttempts
    // would otherwise allow 3 attempts.
    node.retry = { maxAttempts: 3, backoffMs: 10, backoffFactor: 1, idempotent: false };
    const graph = makeGraph([node], []);
    const events = await executeGraphCollect(graph, { registry });
    expect(graphFinishedStatus(events)).toBe('error');
    expect(attempts).toBe(1);

    // Restore default handler
    registry.register({
      ...registry.get('input')!,
      handler: async (_node, _ctx) => ({ output: { value: '', name: 'x' } }),
    });
  });

  it('should interrupt the backoff sleep and stop retrying when the run signal aborts', async () => {
    let attempts = 0;
    registry.register({
      ...registry.get('input')!,
      handler: async () => {
        attempts++;
        throw new Error('transient');
      },
    });

    const node = makeNode('n1', 'input', { name: 'x', type: 'text' });
    // A long backoff that would normally take ~1s per retry — the abort
    // should cut this short well before that.
    node.retry = { maxAttempts: 5, backoffMs: 1000, backoffFactor: 1 };
    const graph = makeGraph([node], []);

    const controller = new AbortController();
    const start = Date.now();
    // Abort shortly after the first attempt fails, while the executor is
    // sleeping for the backoff delay.
    setTimeout(() => controller.abort(), 20);

    const events = await executeGraphCollect(graph, { registry, signal: controller.signal });
    const elapsed = Date.now() - start;

    expect(graphFinishedStatus(events)).toBe('error');
    // Should not have run all 5 attempts, and should complete well
    // before 5 * 1000ms of backoff would have elapsed.
    expect(attempts).toBeLessThan(5);
    expect(elapsed).toBeLessThan(1000);

    // Restore default handler
    registry.register({
      ...registry.get('input')!,
      handler: async (_node, _ctx) => ({ output: { value: '', name: 'x' } }),
    });
  });
});

describe('abort boundary', () => {
  const registry = createDefaultNodeTypes();

  it('starts no node when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    let calls = 0;
    registry.register({
      ...registry.get('input')!,
      handler: async () => {
        calls++;
        return { output: { value: '', name: 'x' } };
      },
    });
    const graph = makeGraph([makeNode('n1', 'input', { name: 'x', type: 'text' })], []);
    const events = await executeGraphCollect(graph, { registry, signal: controller.signal });
    expect(calls).toBe(0);
    expect(graphFinishedStatus(events)).toBe('error');
    const finish = events.find(
      (event): event is Extract<GraphEvent, { type: 'graph-finished' }> =>
        event.type === 'graph-finished',
    );
    expect(finish?.error).toBe('Stopped by user.');
  });

  it('stops before the next node when a handler aborts the run', async () => {
    const controller = new AbortController();
    const calls: string[] = [];
    registry.register({
      ...registry.get('input')!,
      handler: async (node) => {
        calls.push(node.id);
        if (node.id === 'n1') controller.abort();
        return { output: { value: node.id, name: node.id } };
      },
    });
    const graph = makeGraph(
      [
        makeNode('n1', 'input', { name: 'a', type: 'text' }),
        makeNode('n2', 'input', { name: 'b', type: 'text' }),
      ],
      [makeEdge('e1', 'n1', 'n2')],
    );
    const events = await executeGraphCollect(graph, { registry, signal: controller.signal });
    expect(calls).toEqual(['n1']);
    expect(graphFinishedStatus(events)).toBe('error');
    expect(eventTypes(events).filter((type) => type === 'node-started')).toHaveLength(1);
  });
});

describe('onError policy', () => {
  const registry = createDefaultNodeTypes();

  it('should halt on error by default', async () => {
    registry.register({
      ...registry.get('input')!,
      handler: async () => {
        throw new Error('fail');
      },
    });

    const n1 = makeNode('n1', 'input', { name: 'x', type: 'text' });
    const n2 = makeNode('n2', 'input', { name: 'y', type: 'text' });
    const graph = makeGraph([n1, n2], []);
    const events = await executeGraphCollect(graph, { registry });
    expect(graphFinishedStatus(events)).toBe('error');

    registry.register({
      ...registry.get('input')!,
      handler: async (_node, _ctx) => ({ output: { value: '', name: 'x' } }),
    });
  });

  it("should continue when onError is 'continue'", async () => {
    let callCount = 0;
    registry.register({
      ...registry.get('input')!,
      handler: async (node, _ctx) => {
        callCount++;
        const cfg = node.config as { name: string };
        if (cfg.name === 'fail') throw new Error('fail');
        return { output: { value: 'ok', name: cfg.name } };
      },
    });

    const n1 = makeNode('n1', 'input', { name: 'fail', type: 'text' });
    n1.onError = 'continue';
    const n2 = makeNode('n2', 'input', { name: 'ok', type: 'text' });
    const graph = makeGraph([n1, n2], []);
    const events = await executeGraphCollect(graph, { registry });
    expect(graphFinishedStatus(events)).toBe('ok');
    expect(callCount).toBe(2);

    registry.register({
      ...registry.get('input')!,
      handler: async (_node, _ctx) => ({ output: { value: '', name: 'x' } }),
    });
  });
});

describe('dry-run mode', () => {
  const registry = createDefaultNodeTypes();

  it('should use fixture data when available', async () => {
    const n1 = makeNode('n1', 'input', { name: 'x', type: 'text' });
    const graph = makeGraph([n1], []);
    const fixtures = new Map<string, unknown>();
    fixtures.set('n1', { value: 'fixture-val', name: 'x' });
    const events = await executeGraphCollect(graph, { registry, dryRun: true, fixtures });
    expect(graphFinishedStatus(events)).toBe('ok');
    const finished = (
      events.filter((e) => e.type === 'node-finished') as Extract<
        GraphEvent,
        { type: 'node-finished' }
      >[]
    )[0];
    expect(finished.output).toEqual({ value: 'fixture-val', name: 'x' });
  });

  it('should run handler when no fixture is provided', async () => {
    const n1 = makeNode('n1', 'input', { name: 'x', type: 'text', defaultValue: 'real' });
    const graph = makeGraph([n1], []);
    const events = await executeGraphCollect(graph, { registry, dryRun: true });
    expect(graphFinishedStatus(events)).toBe('ok');
  });

  it('should use a fixture before requiring a handler registry entry', async () => {
    const node = makeNode('http-node', 'http', { url: 'https://example.com' });
    const graph = makeGraph([node], []);
    const fixtures = new Map<string, unknown>([['http-node', { ok: true }]]);
    const events = await executeGraphCollect(graph, {
      registry: new NodeTypeRegistry(),
      dryRun: true,
      fixtures,
    });

    expect(graphFinishedStatus(events)).toBe('ok');
    const finished = events.find(
      (event): event is Extract<GraphEvent, { type: 'node-finished' }> =>
        event.type === 'node-finished',
    );
    expect(finished?.output).toEqual({ ok: true });
  });
});

describe('suspend mode', () => {
  const registry = createDefaultNodeTypes();

  it('should suspend at the specified node', async () => {
    const n1 = makeNode('n1', 'input', { name: 'x', type: 'text', defaultValue: 'val' });
    const n2 = makeNode('n2', 'input', { name: 'y', type: 'text', defaultValue: 'val2' });
    const graph = makeGraph([n1, n2], []);
    const events = await executeGraphCollect(graph, { registry, suspendAtNodeId: 'n2' });
    expect(graphFinishedStatus(events)).toBe('suspended');
  });
});
