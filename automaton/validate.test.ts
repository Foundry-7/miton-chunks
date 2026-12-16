import { describe, it, expect } from 'vitest';
import { validateGraph, checkVersion } from './validate';
import { createDefaultNodeTypes } from './nodeTypes';
import type { WorkflowGraph, WorkflowNode } from './schema';

function makeNode(id: string, kind: WorkflowNode['kind']): WorkflowNode {
  const defaults: Record<WorkflowNode['kind'], WorkflowNode['config']> = {
    trigger: { schedule: '0 9 * * 1-5' },
    input: { name: 'x', type: 'text' },
    llm: { providerId: 'a', modelId: 'b', prompt: 'c' },
    tool: { toolName: 'bash', inputTemplate: '{}' },
    branch: { expression: '$in.value == true' },
    loop: { condition: '$in.value == true', maxIterations: 5 },
    merge: { strategy: 'all' },
    code: { language: 'js', source: 'return 1' },
    subagent: { subagentName: 'explorer', taskTemplate: 'do something' },
    output: { format: 'text' },
    http: { method: 'GET', url: 'https://example.com' },
    rss: { url: 'https://example.com/feed.xml' },
    email: { to: 'a@b.com', subject: 'Test', body: 'Hello' },
    'fs-watch': { path: './src', events: ['create'] },
    'git-event': { eventTypes: ['push'] },
    approval: { prompt: 'Approve?' },
    moirai_advance: { milestoneTitle: 'Release' },
    memory_write: { content: 'Workflow completed' },
  };
  return {
    id,
    kind,
    label: id,
    position: { x: 0, y: 0 },
    config: defaults[kind],
  } as WorkflowNode;
}

describe('validateGraph', () => {
  const registry = createDefaultNodeTypes();

  it('should return no errors for a valid graph', () => {
    const graph: WorkflowGraph = {
      version: 2,
      name: 'test',
      nodes: [makeNode('a', 'input'), makeNode('b', 'output')],
      edges: [{ id: 'e1', source: 'a', target: 'b' }],
    };
    expect(validateGraph(graph, registry)).toEqual([]);
  });

  it('should return no errors for an empty graph', () => {
    const graph: WorkflowGraph = { version: 2, name: 'test', nodes: [], edges: [] };
    expect(validateGraph(graph, registry)).toEqual([]);
  });

  it('should detect duplicate node ids', () => {
    const graph: WorkflowGraph = {
      version: 2,
      name: 'test',
      nodes: [makeNode('a', 'input'), makeNode('a', 'output')],
      edges: [],
    };
    const errors = validateGraph(graph, registry);
    expect(errors).toHaveLength(1);
    expect(errors[0].code).toBe('duplicate_id');
  });

  it('should detect edges referencing nonexistent nodes', () => {
    const graph: WorkflowGraph = {
      version: 2,
      name: 'test',
      nodes: [makeNode('a', 'input')],
      edges: [{ id: 'e1', source: 'a', target: 'ghost' }],
    };
    const errors = validateGraph(graph, registry);
    expect(errors.some((e) => e.code === 'missing_target_node')).toBe(true);
  });

  it('should detect nodes with unknown kinds', () => {
    const graph: WorkflowGraph = {
      version: 2,
      name: 'test',
      nodes: [makeNode('x', 'unknown' as WorkflowNode['kind'])],
      edges: [],
    };
    const errors = validateGraph(graph, registry);
    expect(errors.some((e) => e.code === 'unknown_kind')).toBe(true);
  });

  it('should detect invalid sourceHandle values', () => {
    const graph: WorkflowGraph = {
      version: 2,
      name: 'test',
      nodes: [makeNode('a', 'input'), makeNode('b', 'branch')],
      edges: [
        { id: 'e1', source: 'a', target: 'b' },
        { id: 'e2', source: 'b', target: 'a', sourceHandle: 'nonexistent' },
      ],
    };
    const errors = validateGraph(graph, registry);
    expect(errors.some((e) => e.code === 'invalid_handle')).toBe(true);
  });

  it('should accept valid branch handles', () => {
    const graph: WorkflowGraph = {
      version: 2,
      name: 'test',
      nodes: [makeNode('a', 'input'), makeNode('b', 'branch'), makeNode('c', 'output')],
      edges: [
        { id: 'e1', source: 'a', target: 'b' },
        { id: 'e2', source: 'b', target: 'c', sourceHandle: 'true' },
      ],
    };
    const errors = validateGraph(graph, registry);
    expect(errors.filter((e) => e.code === 'invalid_handle')).toEqual([]);
  });
});

describe('checkVersion', () => {
  it('should return no errors for version 2', () => {
    const graph: WorkflowGraph = { version: 2, name: 't', nodes: [], edges: [] };
    expect(checkVersion(graph)).toEqual([]);
  });

  it('should return an error for version 1', () => {
    const graph = { version: 1, name: 't', nodes: [], edges: [] } as unknown as WorkflowGraph;
    const errors = checkVersion(graph);
    expect(errors).toHaveLength(1);
    expect(errors[0].code).toBe('version_mismatch');
  });
});
