/**
 * Phase 7.10.4a (ADR-0038 §2 / ADR-0010) — the workflow runner publishes run
 * start, node enter / exit, terminal state, and the two blocking cases:
 * an `approval` node (`awaiting_permission`) and a suspended run
 * (`awaiting_user_input`). Nested runs carry `parentAgentRunId`.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  createAttentionPublisher,
  setAttentionSink,
  type AttentionContext,
  type AttentionRecord,
  type AttentionSink,
} from './attention';
import { executeGraphCollect } from './executor';
import { createDefaultNodeTypes } from './nodeTypes';
import type { NodeHandlerContext, WorkflowGraph, WorkflowNode } from './schema';

let published: AttentionRecord[] = [];

const sink: AttentionSink = {
  publish: (record) => {
    published.push(record);
  },
  retract: () => {},
};

beforeEach(() => {
  published = [];
  setAttentionSink(sink);
});

afterEach(() => {
  setAttentionSink(null);
});

const CONTEXT: AttentionContext = { projectId: 'miton-web', chronicleId: 'chron-1' };

function makeNode(
  id: string,
  kind: WorkflowNode['kind'],
  config: WorkflowNode['config'],
  label?: string,
): WorkflowNode {
  return { id, kind, label: label ?? id, position: { x: 0, y: 0 }, config } as WorkflowNode;
}

function makeGraph(nodes: WorkflowNode[], name = 'Nightly digest'): WorkflowGraph {
  return { version: 2, name, nodes, edges: [] };
}

describe('workflow run → attention', () => {
  let registry: ReturnType<typeof createDefaultNodeTypes>;

  beforeEach(() => {
    registry = createDefaultNodeTypes();
  });

  it('publishes started → node enter → node exit → completed', async () => {
    const graph = makeGraph([makeNode('n1', 'input', { name: 'seed', type: 'text' }, 'Seed')]);

    await executeGraphCollect(graph, { registry, runId: 'run-1', attention: CONTEXT });

    expect(published.map((r) => r.lastEvent.kind)).toEqual([
      'workflow-started',
      'workflow-node-started',
      'workflow-node-finished',
      'workflow-completed',
    ]);
    expect(published.map((r) => r.state)).toEqual(['running', 'running', 'running', 'completed']);
    for (const record of published) {
      expect(record.kind).toBe('workflow_run');
      expect(record.agentRunId).toBe('run-1');
      expect(record.projectId).toBe('miton-web');
      expect(record.chronicleId).toBe('chron-1');
    }
  });

  it('publishes awaiting_permission for an approval node and clears it on exit', async () => {
    registry.register({
      ...registry.get('approval')!,
      handler: async () => ({ output: { decision: 'approve' } }),
    });
    const graph = makeGraph([
      makeNode('n1', 'approval', { prompt: 'Deploy to production?' }, 'Deploy gate'),
    ]);

    await executeGraphCollect(graph, { registry, runId: 'run-2', attention: CONTEXT });

    const asking = published.find((r) => r.state === 'awaiting_permission');
    expect(asking).toBeDefined();
    expect(asking?.summary).toContain('Deploy to production?');
    // The record must not stay parked once the user has answered.
    expect(published.at(-1)?.state).toBe('completed');
  });

  it('publishes awaiting_user_input when the run suspends at a node', async () => {
    const graph = makeGraph([
      makeNode('n1', 'input', { name: 'seed', type: 'text' }, 'Seed'),
      makeNode('n2', 'output', { format: 'text' }, 'Report'),
    ]);

    await executeGraphCollect(graph, {
      registry,
      runId: 'run-3',
      suspendAtNodeId: 'n2',
      attention: CONTEXT,
    });

    const suspended = published.at(-1);
    expect(suspended?.state).toBe('awaiting_user_input');
    expect(suspended?.lastEvent.kind).toBe('workflow-suspended');
    expect(suspended?.summary).toContain('Report');
  });

  it('publishes crashed when a halting node fails', async () => {
    registry.register({
      ...registry.get('code')!,
      handler: async () => {
        throw new Error('boom in the sandbox');
      },
    });
    const graph = makeGraph([
      makeNode('n1', 'code', { language: 'js', source: 'throw new Error(1)' }, 'Transform'),
    ]);

    await executeGraphCollect(graph, { registry, runId: 'run-4', attention: CONTEXT });

    const terminal = published.at(-1);
    expect(terminal?.state).toBe('crashed');
    expect(terminal?.summary).toContain('boom in the sandbox');
  });

  it('publishes crashed when the graph fails validation', async () => {
    // Two nodes with the same id never reach execution.
    const graph = makeGraph([
      makeNode('n1', 'input', { name: 'a', type: 'text' }),
      makeNode('n1', 'input', { name: 'b', type: 'text' }),
    ]);

    await executeGraphCollect(graph, { registry, runId: 'run-5', attention: CONTEXT });

    expect(published.map((r) => r.state)).toEqual(['running', 'crashed']);
  });

  it('hands handlers a context parented to the workflow run', async () => {
    let seen: NodeHandlerContext['attention'];
    registry.register({
      ...registry.get('subagent')!,
      handler: async (_node, ctx) => {
        seen = ctx.attention;
        // A nested run publishes with the context it was handed.
        createAttentionPublisher({
          kind: 'verifier_subagent',
          agentRunId: 'nested-1',
          ...(ctx.attention !== undefined ? { context: ctx.attention } : {}),
        }).publish('running', 'nested subagent started');
        return { output: 'ok' };
      },
    });
    const graph = makeGraph([
      makeNode('n1', 'subagent', { subagentName: 'verifier', taskTemplate: 'check' }, 'Verify'),
    ]);

    await executeGraphCollect(graph, { registry, runId: 'run-6', attention: CONTEXT });

    expect(seen).toEqual({ ...CONTEXT, parentAgentRunId: 'run-6' });
    const nested = published.find((r) => r.agentRunId === 'nested-1');
    expect(nested?.parentAgentRunId).toBe('run-6');
    expect(nested?.kind).toBe('verifier_subagent');
  });

  it('publishes nothing when the host supplied no attention context', async () => {
    const graph = makeGraph([makeNode('n1', 'input', { name: 'seed', type: 'text' })]);
    await executeGraphCollect(graph, { registry, runId: 'run-7' });
    expect(published).toHaveLength(0);
  });

  it('publishes stalled when a node exceeds the stall timeout, then clears on exit', async () => {
    registry.register({
      ...registry.get('code')!,
      handler: async () => {
        await new Promise((resolve) => setTimeout(resolve, 80));
        return { output: 'slow-ok' };
      },
    });
    const graph = makeGraph([
      makeNode('n1', 'code', { language: 'js', source: 'await sleep(80)' }, 'Slow transform'),
    ]);

    await executeGraphCollect(graph, {
      registry,
      runId: 'run-8',
      attention: CONTEXT,
      stallTimeoutMs: 20,
    });

    const stalled = published.find((r) => r.state === 'stalled');
    expect(stalled).toBeDefined();
    expect(stalled?.lastEvent.kind).toBe('workflow-stalled');
    expect(stalled?.summary).toContain('Slow transform');
    // Node exit / completed must clear the stall so the badge does not linger.
    expect(published.at(-1)?.state).toBe('completed');
    expect(published.some((r) => r.lastEvent.kind === 'workflow-node-finished')).toBe(true);
  });
});
