import { describe, it, expect } from 'vitest';
import { exportGraph, importGraph } from './format';
import type { WorkflowGraph } from './schema';

const sampleGraph: WorkflowGraph = {
  version: 2,
  name: 'Test Workflow',
  nodes: [
    {
      id: 'n1',
      kind: 'input',
      label: 'Input',
      position: { x: 0, y: 0 },
      config: { name: 'x', type: 'text', defaultValue: 'hi' },
    },
  ],
  edges: [],
};

describe('exportGraph', () => {
  it('should produce valid JSON with the correct format', () => {
    const json = exportGraph(sampleGraph);
    const parsed = JSON.parse(json);
    expect(parsed.format).toBe('miton-workflow');
    expect(parsed.version).toBe(2);
    expect(parsed.name).toBe('Test Workflow');
    expect(parsed.graph).toEqual(sampleGraph);
  });
});

describe('importGraph', () => {
  it('should import a valid .miton JSON string', () => {
    const json = exportGraph(sampleGraph);
    const result = importGraph(json);
    expect('graph' in result).toBe(true);
    if ('graph' in result) {
      expect(result.graph.name).toBe('Test Workflow');
      expect(result.graph.nodes).toHaveLength(1);
    }
  });

  it('should reject invalid JSON', () => {
    const result = importGraph('not json {{{');
    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error.code).toBe('invalid_json');
    }
  });

  it('should reject wrong format', () => {
    const json = JSON.stringify({ format: 'other', version: 2, graph: sampleGraph });
    const result = importGraph(json);
    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error.code).toBe('unknown_format');
    }
  });

  it('should reject wrong version', () => {
    const json = JSON.stringify({ format: 'miton-workflow', version: 1, graph: sampleGraph });
    const result = importGraph(json);
    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error.code).toBe('version_mismatch');
    }
  });

  it('should reject missing graph field', () => {
    const json = JSON.stringify({ format: 'miton-workflow', version: 2 });
    const result = importGraph(json);
    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error.code).toBe('missing_graph');
    }
  });

  it('should round-trip export then import', () => {
    const json = exportGraph(sampleGraph);
    const result = importGraph(json);
    expect('graph' in result).toBe(true);
    if ('graph' in result) {
      expect(result.graph).toEqual(sampleGraph);
    }
  });
});
