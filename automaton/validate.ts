/**
 * Graph validation — checks that a WorkflowGraph is structurally sound
 * before execution or export.
 */

import type { WorkflowGraph, WorkflowNode } from './schema';
import type { NodeTypeRegistry } from './nodeTypes';

export interface ValidationError {
  /** Short code (e.g. "duplicate_id", "missing_node", "invalid_handle"). */
  code: string;
  /** Human-readable message. */
  message: string;
  /** The node or edge id that is the source of the error, if applicable. */
  refId?: string;
}

/**
 * Validate a WorkflowGraph against its node type registry. During a dry run,
 * nodes with explicit fixture values may be listed in
 * `allowUnregisteredNodeIds`; their handlers will never be invoked.
 *
 * Checks performed:
 * 1. Duplicate node ids.
 * 2. Edges referencing nonexistent nodes.
 * 3. Edges with sourceHandle values not declared by the source node's type.
 * 4. Nodes with a kind not present in the registry.
 * 5. No-op: a graph with zero nodes is valid (empty graph).
 *
 * @returns An array of ValidationErrors. Empty if the graph is valid.
 */
export function validateGraph(
  graph: WorkflowGraph,
  registry: NodeTypeRegistry,
  allowUnregisteredNodeIds?: ReadonlySet<string>,
): ValidationError[] {
  const errors: ValidationError[] = [];
  const nodeIds = new Set<string>();

  // 1. Duplicate node ids.
  for (const node of graph.nodes) {
    if (nodeIds.has(node.id)) {
      errors.push({
        code: 'duplicate_id',
        message: `Duplicate node id: "${node.id}".`,
        refId: node.id,
      });
    }
    nodeIds.add(node.id);
  }

  // 2. Edges referencing nonexistent nodes.
  for (const edge of graph.edges) {
    if (!nodeIds.has(edge.source)) {
      errors.push({
        code: 'missing_source_node',
        message: `Edge "${edge.id}" references source node "${edge.source}" which does not exist.`,
        refId: edge.id,
      });
    }
    if (!nodeIds.has(edge.target)) {
      errors.push({
        code: 'missing_target_node',
        message: `Edge "${edge.id}" references target node "${edge.target}" which does not exist.`,
        refId: edge.id,
      });
    }
  }

  // 3. Nodes with a kind not in the registry.
  for (const node of graph.nodes) {
    if (!registry.has(node.kind) && !allowUnregisteredNodeIds?.has(node.id)) {
      errors.push({
        code: 'unknown_kind',
        message: `Node "${node.id}" has unknown kind "${node.kind}".`,
        refId: node.id,
      });
    }
  }

  // 4. Edges with sourceHandle not declared by the source node type.
  const nodeById = new Map<string, WorkflowNode>();
  for (const node of graph.nodes) {
    nodeById.set(node.id, node);
  }

  for (const edge of graph.edges) {
    if (edge.sourceHandle === undefined) continue;
    const sourceNode = nodeById.get(edge.source);
    if (!sourceNode) continue; // already reported as missing_source_node
    const nodeType = registry.get(sourceNode.kind);
    if (!nodeType) continue; // already reported as unknown_kind
    const outputHandles = nodeType.handles.filter((h) => h.type === 'output').map((h) => h.id);
    if (!outputHandles.includes(edge.sourceHandle)) {
      errors.push({
        code: 'invalid_handle',
        message: `Edge "${edge.id}" uses sourceHandle "${edge.sourceHandle}" but node "${sourceNode.kind}" only exposes output handles: [${outputHandles.join(', ')}].`,
        refId: edge.id,
      });
    }
  }

  return errors;
}

/**
 * Check that `graph.version` is the expected value (2).
 * Returns an error array with at most one entry.
 */
export function checkVersion(graph: WorkflowGraph): ValidationError[] {
  if (graph.version !== 2) {
    return [
      {
        code: 'version_mismatch',
        message: `Expected graph version 2, got ${graph.version}.`,
      },
    ];
  }
  return [];
}
