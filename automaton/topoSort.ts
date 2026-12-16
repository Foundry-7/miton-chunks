/**
 * Topological sort of a workflow graph using Kahn's algorithm.
 *
 * Returns a topological ordering of node ids. If the graph contains a
 * cycle, returns a CycleError with the ids of all nodes that are part
 * of the cycle.
 */

import type { WorkflowGraph, WorkflowEdge } from './schema';

export interface TopoSortResult {
  /** Topologically ordered node ids. Empty if a cycle was found. */
  order: string[];
  /** Non-null if the graph contains a cycle. */
  error: CycleError | null;
}

export class CycleError extends Error {
  /** The ids of the nodes that form the cycle. */
  readonly cycleNodeIds: string[];

  constructor(cycleNodeIds: string[]) {
    super(`Cycle detected in workflow graph: ${cycleNodeIds.join(' → ')}`);
    this.name = 'CycleError';
    this.cycleNodeIds = cycleNodeIds;
  }
}

/**
 * Topologically sort the nodes in `graph` using Kahn's algorithm.
 *
 * @returns A TopoSortResult with the ordering or a CycleError.
 */
export function topoSort(graph: WorkflowGraph): TopoSortResult {
  const nodeIds = new Set(graph.nodes.map((n) => n.id));

  // Build adjacency list and in-degree map.
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  for (const nodeId of nodeIds) {
    inDegree.set(nodeId, 0);
    adjacency.set(nodeId, []);
  }

  for (const edge of graph.edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) {
      // Skip edges that reference nonexistent nodes.
      continue;
    }
    adjacency.get(edge.source)?.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  // Seed the queue with all nodes that have in-degree 0.
  const queue: string[] = [];
  for (const nodeId of nodeIds) {
    if (inDegree.get(nodeId) === 0) {
      queue.push(nodeId);
    }
  }

  const order: string[] = [];

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    order.push(current);

    for (const neighbour of adjacency.get(current) ?? []) {
      const deg = (inDegree.get(neighbour) ?? 1) - 1;
      inDegree.set(neighbour, deg);
      if (deg === 0) {
        queue.push(neighbour);
      }
    }
  }

  if (order.length < nodeIds.size) {
    // Some nodes were not reached — a cycle exists among the remaining nodes.
    const remaining = [...nodeIds].filter((id) => !order.includes(id));
    return { order: [], error: new CycleError(remaining) };
  }

  return { order, error: null };
}

/**
 * Derive the set of upstream node ids that directly feed into `nodeId`
 * via edges (ignoring sourceHandle for this purpose).
 */
export function getUpstreamNodes(graph: WorkflowGraph, nodeId: string): string[] {
  return graph.edges.filter((e) => e.target === nodeId).map((e) => e.source);
}

/**
 * Derive the set of downstream node ids that `nodeId` feeds into.
 */
export function getDownstreamNodes(graph: WorkflowGraph, nodeId: string): string[] {
  return graph.edges.filter((e) => e.source === nodeId).map((e) => e.target);
}

/**
 * Return the edges from `sourceId` to `targetId` with a specific
 * sourceHandle, or any edge if handle is undefined.
 */
export function getEdgesToTarget(
  graph: WorkflowGraph,
  sourceId: string,
  targetId: string,
  sourceHandle?: string,
): WorkflowEdge[] {
  return graph.edges.filter(
    (e) =>
      e.source === sourceId &&
      e.target === targetId &&
      (sourceHandle === undefined || e.sourceHandle === sourceHandle),
  );
}
