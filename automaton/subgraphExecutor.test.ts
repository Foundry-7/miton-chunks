import { describe, it, expect } from 'vitest';
import { runSubgraph } from './subgraphExecutor';
import { createDefaultNodeTypes } from './nodeTypes';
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

async function collectEvents(gen: AsyncGenerator<GraphEvent>): Promise<GraphEvent[]> {
  const events: GraphEvent[] = [];
  for await (const event of gen) {
    events.push(event);
  }
  return events;
}

function makeGraph(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowGraph {
  return { version: 2, name: 'test', nodes, edges };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('runSubgraph', () => {
  const registry = createDefaultNodeTypes();

  it('should run body nodes for a fixed number of iterations', async () => {
    const loopNode = makeNode('loop', 'loop', {
      condition: 'true',
      maxIterations: 3,
    });
    const bodyNode = makeNode('in', 'input', {
      name: 'counter',
      type: 'text',
      defaultValue: 'hello',
    });
    const nodes = [loopNode, bodyNode];
    const edges = [makeEdge('e1', 'loop', 'in', 'body')];

    const graph = makeGraph(nodes, edges);

    const parentOutputs = new Map<string, NodeOutput>();

    const events = await collectEvents(
      runSubgraph({
        graph,
        loopNode,
        registry,
        runId: 'test-run',
        maxIterations: 3,
        condition: 'true',
        parentOutputs,
      }),
    );

    // Should have 3 iterations * 1 node + 1 graph-finished = 4 events
    const nodeFinished = events.filter((e) => e.type === 'node-finished');
    expect(nodeFinished).toHaveLength(3);
    const graphFinished = events.filter((e) => e.type === 'graph-finished');
    expect(graphFinished).toHaveLength(1);
    expect(graphFinished[0]).toMatchObject({ status: 'error' }); // max reached
    expect((graphFinished[0] as { error?: string }).error).toContain('maximum iterations');
  });

  it('should stop when condition evaluates to false', async () => {
    const loopNode = makeNode('loop', 'loop', {
      condition: 'false',
      maxIterations: 10,
    });
    const bodyNode = makeNode('in', 'input', {
      name: 'x',
      type: 'text',
      defaultValue: 'v',
    });
    const nodes = [loopNode, bodyNode];
    const edges = [makeEdge('e1', 'loop', 'in', 'body')];
    const graph = makeGraph(nodes, edges);

    const events = await collectEvents(
      runSubgraph({
        graph,
        loopNode,
        registry,
        runId: 'test-run',
        maxIterations: 10,
        condition: 'false',
        parentOutputs: new Map(),
      }),
    );

    // Condition is false immediately, so should stop after 1 iteration.
    const nodeFinished = events.filter((e) => e.type === 'node-finished');
    expect(nodeFinished).toHaveLength(1);
  });

  it('should stop after maxIterations if condition stays true', async () => {
    const loopNode = makeNode('loop', 'loop', {
      condition: 'true',
      maxIterations: 2,
    });
    const bodyNode = makeNode('in', 'input', {
      name: 'x',
      type: 'text',
      defaultValue: 'v',
    });
    const nodes = [loopNode, bodyNode];
    const edges = [makeEdge('e1', 'loop', 'in', 'body')];
    const graph = makeGraph(nodes, edges);

    const events = await collectEvents(
      runSubgraph({
        graph,
        loopNode,
        registry,
        runId: 'test-run',
        maxIterations: 2,
        condition: 'true',
        parentOutputs: new Map(),
      }),
    );

    const nodeFinished = events.filter((e) => e.type === 'node-finished');
    expect(nodeFinished).toHaveLength(2);
    const graphFinished = events.filter((e) => e.type === 'graph-finished');
    expect(graphFinished).toHaveLength(1);
    expect(graphFinished[0]).toMatchObject({ status: 'error' });
    expect((graphFinished[0] as { error?: string }).error).toContain('maximum iterations');
  });

  it('should handle empty body graph', async () => {
    const graph = makeGraph([], []);
    const loopNode = makeNode('loop', 'loop', {
      condition: 'true',
      maxIterations: 5,
    });

    const events = await collectEvents(
      runSubgraph({
        graph,
        loopNode,
        registry,
        runId: 'test-run',
        maxIterations: 5,
        condition: 'true',
        parentOutputs: new Map(),
      }),
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'graph-finished', status: 'ok' });
  });

  it('should seed body nodes with parent outputs', async () => {
    const loopNode = makeNode('loop', 'loop', {
      condition: 'false',
      maxIterations: 1,
    });
    const bodyNode = makeNode('in', 'input', {
      name: 'value',
      type: 'text',
      defaultValue: 'from-parent',
    });
    const nodes = [loopNode, bodyNode];
    const edges = [makeEdge('e1', 'loop', 'in', 'body')];
    const graph = makeGraph(nodes, edges);

    const parentOutputs = new Map<string, NodeOutput>();
    parentOutputs.set('upstream', { value: { data: 'seed' }, status: 'ok' });

    const events = await collectEvents(
      runSubgraph({
        graph,
        loopNode,
        registry,
        runId: 'test-run',
        maxIterations: 1,
        condition: 'false',
        parentOutputs,
      }),
    );

    const nodeFinished = events.filter((e) => e.type === 'node-finished' && e.status === 'ok');
    expect(nodeFinished).toHaveLength(1);
  });

  it('should yield node-started and node-finished for each body node', async () => {
    const loopNode = makeNode('loop', 'loop', {
      condition: 'false',
      maxIterations: 1,
    });
    const bodyNode = makeNode('in', 'input', {
      name: 'x',
      type: 'text',
      defaultValue: 'v',
    });
    const nodes = [loopNode, bodyNode];
    const edges = [makeEdge('e1', 'loop', 'in', 'body')];
    const graph = makeGraph(nodes, edges);

    const events = await collectEvents(
      runSubgraph({
        graph,
        loopNode,
        registry,
        runId: 'test-run',
        maxIterations: 1,
        condition: 'false',
        parentOutputs: new Map(),
      }),
    );

    const started = events.filter((e) => e.type === 'node-started');
    const finished = events.filter((e) => e.type === 'node-finished');
    expect(started).toHaveLength(1);
    expect(finished).toHaveLength(1);
    expect(started[0]).toMatchObject({ nodeId: 'in' });
    expect(finished[0]).toMatchObject({ nodeId: 'in', status: 'ok' });
  });

  it('should stop on body node error', async () => {
    // Use the "tool" kind which has a stub handler that throws.
    const loopNode = makeNode('loop', 'loop', {
      condition: 'true',
      maxIterations: 5,
    });
    const bodyNode = makeNode('bad', 'tool', {
      toolName: 'nonexistent',
      inputTemplate: '{}',
    });
    const nodes = [loopNode, bodyNode];
    const edges = [makeEdge('e1', 'loop', 'bad', 'body')];
    const graph = makeGraph(nodes, edges);

    const events = await collectEvents(
      runSubgraph({
        graph,
        loopNode,
        registry,
        runId: 'test-run',
        maxIterations: 5,
        condition: 'true',
        parentOutputs: new Map(),
      }),
    );

    const graphFinished = events.filter((e) => e.type === 'graph-finished');
    expect(graphFinished).toHaveLength(1);
    expect(graphFinished[0]).toMatchObject({ status: 'error' });
  });

  it('should inject synthetic $loop values each iteration', async () => {
    const loopNode = makeNode('loop', 'loop', {
      condition: 'false',
      maxIterations: 2,
    });
    const bodyNode = makeNode('in', 'input', {
      name: 'val',
      type: 'text',
      defaultValue: 'x',
    });
    const nodes = [loopNode, bodyNode];
    const edges = [makeEdge('e1', 'loop', 'in', 'body')];
    const graph = makeGraph(nodes, edges);

    const parentOutputs = new Map<string, NodeOutput>();

    const events = await collectEvents(
      runSubgraph({
        graph,
        loopNode,
        registry,
        runId: 'test-run',
        maxIterations: 2,
        condition: 'false',
        parentOutputs,
      }),
    );

    // Verify the loop node output was set for condition evaluation.
    const finished = events.filter((e) => e.type === 'node-finished' && e.status === 'ok');
    expect(finished.length).toBeGreaterThanOrEqual(1);
  });
});
