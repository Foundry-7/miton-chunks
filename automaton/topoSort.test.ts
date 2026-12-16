import { describe, it, expect } from 'vitest';
import { topoSort, CycleError, getUpstreamNodes, getDownstreamNodes } from './topoSort';
import type { WorkflowGraph } from './schema';

function makeGraph(nodes: string[], edges: [source: string, target: string][]): WorkflowGraph {
  return {
    version: 2,
    name: 'test',
    nodes: nodes.map((id) => ({
      id,
      kind: 'input' as const,
      label: id,
      position: { x: 0, y: 0 },
      config: { name: id, type: 'text' as const },
    })),
    edges: edges.map(([source, target], i) => ({
      id: `e${i}`,
      source,
      target,
    })),
  };
}

describe('topoSort', () => {
  it('should return empty order for an empty graph', () => {
    const graph = makeGraph([], []);
    const result = topoSort(graph);
    expect(result.order).toEqual([]);
    expect(result.error).toBeNull();
  });

  it('should return a single node for a single-node graph', () => {
    const graph = makeGraph(['a'], []);
    const result = topoSort(graph);
    expect(result.order).toEqual(['a']);
    expect(result.error).toBeNull();
  });

  it('should sort a linear chain a -> b -> c', () => {
    const graph = makeGraph(
      ['a', 'b', 'c'],
      [
        ['a', 'b'],
        ['b', 'c'],
      ],
    );
    const result = topoSort(graph);
    expect(result.error).toBeNull();
    expect(result.order).toEqual(['a', 'b', 'c']);
  });

  it('should sort a diamond graph', () => {
    // a -> b, a -> c, b -> d, c -> d
    const graph = makeGraph(
      ['a', 'b', 'c', 'd'],
      [
        ['a', 'b'],
        ['a', 'c'],
        ['b', 'd'],
        ['c', 'd'],
      ],
    );
    const result = topoSort(graph);
    expect(result.error).toBeNull();
    // a must come first, d must come last.
    expect(result.order[0]).toBe('a');
    expect(result.order[3]).toBe('d');
    // b and c can be in either order.
    expect(result.order.slice(1, 3).sort()).toEqual(['b', 'c']);
  });

  it('should detect a simple cycle a -> b -> a', () => {
    const graph = makeGraph(
      ['a', 'b'],
      [
        ['a', 'b'],
        ['b', 'a'],
      ],
    );
    const result = topoSort(graph);
    expect(result.order).toEqual([]);
    expect(result.error).toBeInstanceOf(CycleError);
    expect(result.error!.cycleNodeIds.sort()).toEqual(['a', 'b']);
  });

  it('should detect a self-loop', () => {
    const graph = makeGraph(['a'], [['a', 'a']]);
    const result = topoSort(graph);
    expect(result.error).toBeInstanceOf(CycleError);
    expect(result.error!.cycleNodeIds).toEqual(['a']);
  });

  it('should handle disconnected components', () => {
    // a -> b, c -> d (no cross edges)
    const graph = makeGraph(
      ['a', 'b', 'c', 'd'],
      [
        ['a', 'b'],
        ['c', 'd'],
      ],
    );
    const result = topoSort(graph);
    expect(result.error).toBeNull();
    expect(result.order).toHaveLength(4);
    // a before b, c before d.
    expect(result.order.indexOf('a')).toBeLessThan(result.order.indexOf('b'));
    expect(result.order.indexOf('c')).toBeLessThan(result.order.indexOf('d'));
  });

  it('should skip edges that reference nonexistent nodes', () => {
    const graph = makeGraph(
      ['a', 'b'],
      [
        ['a', 'b'],
        ['a', 'ghost'],
      ],
    );
    const result = topoSort(graph);
    expect(result.error).toBeNull();
    expect(result.order).toEqual(['a', 'b']);
  });
});

describe('getUpstreamNodes', () => {
  it('should return direct upstream nodes', () => {
    const graph = makeGraph(
      ['a', 'b', 'c'],
      [
        ['a', 'b'],
        ['c', 'b'],
      ],
    );
    const upstream = getUpstreamNodes(graph, 'b');
    expect(upstream.sort()).toEqual(['a', 'c']);
  });

  it('should return empty for a root node', () => {
    const graph = makeGraph(['a', 'b'], [['a', 'b']]);
    expect(getUpstreamNodes(graph, 'a')).toEqual([]);
  });
});

describe('getDownstreamNodes', () => {
  it('should return direct downstream nodes', () => {
    const graph = makeGraph(
      ['a', 'b', 'c'],
      [
        ['a', 'b'],
        ['a', 'c'],
      ],
    );
    const downstream = getDownstreamNodes(graph, 'a');
    expect(downstream.sort()).toEqual(['b', 'c']);
  });

  it('should return empty for a leaf node', () => {
    const graph = makeGraph(['a', 'b'], [['a', 'b']]);
    expect(getDownstreamNodes(graph, 'b')).toEqual([]);
  });
});
