/**
 * Subgraph executor — runs a subset of a workflow graph multiple times
 * for the loop node's body.
 *
 * The loop node's "body" output handle connects to the start of the
 * loop body. The body ends at nodes whose edges go back to the loop's
 * input (back edges) or to the loop's "exit" handle. Each iteration
 * re-executes the body from the top, injecting the previous iteration's
 * outputs plus synthetic $loop.iteration / $loop.iteration.outputs values.
 */

import type {
  WorkflowGraph,
  WorkflowNode,
  WorkflowEdge,
  NodeOutput,
  NodeHandlerContext,
  GraphEvent,
} from './schema';
import type { NodeTypeRegistry } from './nodeTypes';
import { topoSort } from './topoSort';
import { validateGraph } from './validate';
import { interpolate } from './interpolate';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface RunSubgraphOptions {
  /** The full graph (needed for node lookups). */
  graph: WorkflowGraph;
  /** The loop node. */
  loopNode: WorkflowNode;
  /** Node type registry. */
  registry: NodeTypeRegistry;
  /** Parent run id. */
  runId: string;
  /** Max iterations (from the loop node's config). */
  maxIterations: number;
  /** Condition expression to evaluate each iteration. Continue while true. */
  condition: string;
  /** Outputs from the parent graph before the loop node. */
  parentOutputs: Map<string, NodeOutput>;
}

export interface RunSubgraphResult {
  /** The outputs from the final iteration (or the last completed iteration on error). */
  outputs: Map<string, NodeOutput>;
  /** The iteration count that actually ran. */
  iterations: number;
  /** Error that terminated the loop early, if any. */
  error: string | null;
  /** All events emitted during the loop. */
  events: GraphEvent[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function buildEdgeIndex(edges: WorkflowEdge[]): Map<string, WorkflowEdge[]> {
  const index = new Map<string, WorkflowEdge[]>();
  for (const edge of edges) {
    const list = index.get(edge.source) ?? [];
    list.push(edge);
    index.set(edge.source, list);
  }
  return index;
}

/**
 * Find the body nodes — all nodes reachable from the loop node's "body"
 * output handle, excluding the loop node itself, stopping at back edges
 * (edges whose target is the loop node) and edges whose sourceHandle
 * is "exit".
 */
function extractBodyNodes(
  loopNodeId: string,
  nodeById: Map<string, WorkflowNode>,
  edgesBySource: Map<string, WorkflowEdge[]>,
): WorkflowNode[] {
  const visited = new Set<string>();
  const queue: string[] = [];

  // Start from the loop node's "body" edges.
  const loopEdges = edgesBySource.get(loopNodeId) ?? [];
  for (const edge of loopEdges) {
    if (edge.sourceHandle === 'body' && !visited.has(edge.target)) {
      queue.push(edge.target);
      visited.add(edge.target);
    }
  }

  // BFS to find all body nodes.
  while (queue.length > 0) {
    const currentId = queue.shift();
    if (currentId === undefined) break;
    const outEdges = edgesBySource.get(currentId) ?? [];
    for (const edge of outEdges) {
      // Stop at back edges (target is the loop node).
      if (edge.target === loopNodeId) continue;
      // Stop at exit handle edges.
      if (edge.sourceHandle === 'exit') continue;
      if (!visited.has(edge.target)) {
        visited.add(edge.target);
        queue.push(edge.target);
      }
    }
  }

  return [...visited]
    .map((id) => nodeById.get(id))
    .filter((n): n is WorkflowNode => n !== undefined);
}

/**
 * Get the topological order of the body nodes within the full graph context,
 * filtered to only include body nodes. This preserves the relative order
 * without requiring the body to be a standalone graph.
 */
function bodyTopoOrder(bodyIds: Set<string>, fullOrder: string[]): string[] {
  return fullOrder.filter((id) => bodyIds.has(id));
}

// ---------------------------------------------------------------------------
// runSubgraph
// ---------------------------------------------------------------------------

/**
 * Execute a loop body subgraph iteratively, yielding GraphEvents.
 *
 * Each iteration:
 * 1. Seeds the outputs with parent outputs + loop synthetic values.
 * 2. Executes body nodes in topological order.
 * 3. Evaluates the condition expression against the current outputs.
 * 4. If condition is false or maxIterations reached, stops.
 *
 * Yields node-started/node-finished events with a synthetic runId that
 * encodes the iteration number (e.g. "run-abc-loop-0", "run-abc-loop-1").
 */
export async function* runSubgraph(options: RunSubgraphOptions): AsyncGenerator<GraphEvent> {
  const { graph, loopNode, registry, runId, maxIterations, condition, parentOutputs } = options;

  // Validate the full graph once upfront.
  const validationErrors = validateGraph(graph, registry);
  if (validationErrors.length > 0) {
    yield {
      type: 'graph-finished',
      runId,
      status: 'error',
      totalDurationMs: 0,
      error: `Validation failed: ${validationErrors.map((e) => e.message).join('; ')}`,
    };
    return;
  }

  // Full topological order.
  const topo = topoSort(graph);
  if (topo.error) {
    yield {
      type: 'graph-finished',
      runId,
      status: 'error',
      totalDurationMs: 0,
      error: topo.error.message,
    };
    return;
  }

  // Build lookups.
  const nodeById = new Map<string, WorkflowNode>();
  for (const node of graph.nodes) {
    nodeById.set(node.id, node);
  }
  const edgesBySource = buildEdgeIndex(graph.edges);

  // Extract body subgraph.
  const bodyNodes = extractBodyNodes(loopNode.id, nodeById, edgesBySource);
  const bodyIds = new Set(bodyNodes.map((n) => n.id));
  const bodyOrder = bodyTopoOrder(bodyIds, topo.order);

  // If body is empty, just evaluate the condition once and exit.
  if (bodyNodes.length === 0) {
    yield {
      type: 'graph-finished',
      runId,
      status: 'ok',
      totalDurationMs: 0,
    };
    return;
  }

  const graphStart = Date.now();
  let lastOutputs: Map<string, NodeOutput> = new Map();
  let error: string | null = null;

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    // Build the iteration-scoped outputs map.
    // Seed with parent outputs, then overlay with last iteration's outputs.
    const iterationOutputs = new Map<string, NodeOutput>(parentOutputs);
    for (const [key, value] of lastOutputs) {
      iterationOutputs.set(key, value);
    }

    // Inject synthetic $loop values.
    iterationOutputs.set(loopNode.id, {
      value: {
        iteration,
        iterations: iteration + 1,
        outputs:
          lastOutputs.size > 0
            ? Object.fromEntries([...lastOutputs].map(([k, v]) => [k, v.value]))
            : null,
      },
      status: 'ok',
    });

    // Execute body nodes in topo order.
    for (const nodeId of bodyOrder) {
      const node = nodeById.get(nodeId);
      if (!node) continue;

      const nodeType = registry.get(node.kind);
      if (!nodeType) {
        error = `No handler registered for kind "${node.kind}".`;
        yield {
          type: 'node-finished',
          runId,
          nodeId,
          status: 'error',
          output: null,
          durationMs: 0,
          error,
        };
        break;
      }

      const context: NodeHandlerContext = {
        outputs: iterationOutputs,
        node,
        runId,
        interpolate: (template: string) => interpolate(template, iterationOutputs),
      };

      yield {
        type: 'node-started',
        runId,
        nodeId,
        startedAt: Date.now(),
      };
      const nodeStart = Date.now();

      try {
        const result = await nodeType.handler(node, context);
        const durationMs = Date.now() - nodeStart;
        iterationOutputs.set(nodeId, {
          value: result.output,
          status: 'ok',
        });
        yield {
          type: 'node-finished',
          runId,
          nodeId,
          status: 'ok',
          output: result.output,
          durationMs,
        };
      } catch (err) {
        const durationMs = Date.now() - nodeStart;
        const errorMsg = err instanceof Error ? err.message : String(err);
        iterationOutputs.set(nodeId, {
          value: null,
          status: 'error',
        });
        yield {
          type: 'node-finished',
          runId,
          nodeId,
          status: 'error',
          output: null,
          durationMs,
          error: errorMsg,
        };
        error = `Node "${nodeId}" (${node.kind}) failed: ${errorMsg}`;
        break;
      }

      // Branch pruning within the loop body.
      if (node.kind === 'branch') {
        const branchResult = iterationOutputs.get(nodeId)?.value as { result: boolean } | undefined;
        const activeHandle = branchResult?.result === true ? 'true' : 'false';
        const downstreamEdges = edgesBySource.get(nodeId) ?? [];
        for (const edge of downstreamEdges) {
          if (edge.sourceHandle && edge.sourceHandle !== activeHandle) {
            const targetNode = nodeById.get(edge.target);
            if (targetNode && !iterationOutputs.has(edge.target)) {
              iterationOutputs.set(edge.target, {
                value: null,
                status: 'error',
              });
            }
          }
        }
      }
    }

    // Snapshot this iteration's body outputs for the next iteration.
    lastOutputs = new Map();
    for (const nodeId of bodyOrder) {
      const output = iterationOutputs.get(nodeId);
      if (output) {
        lastOutputs.set(nodeId, output);
      }
    }

    // If a body node errored, stop the loop.
    if (error !== null) {
      yield {
        type: 'graph-finished',
        runId,
        status: 'error',
        totalDurationMs: Date.now() - graphStart,
        error,
      };
      return;
    }

    // Evaluate the condition. If it's false, exit the loop.
    // Re-inject loop node output for condition evaluation.
    iterationOutputs.set(loopNode.id, {
      value: {
        iteration,
        iterations: iteration + 1,
        outputs: Object.fromEntries([...lastOutputs].map(([k, v]) => [k, v.value])),
      },
      status: 'ok',
    });

    const conditionResult = evaluateCondition(condition, iterationOutputs);
    if (!conditionResult) {
      // Condition is false — exit the loop.
      yield {
        type: 'graph-finished',
        runId,
        status: 'ok',
        totalDurationMs: Date.now() - graphStart,
      };
      return;
    }
  }

  // Max iterations reached.
  yield {
    type: 'graph-finished',
    runId,
    status: 'error',
    totalDurationMs: Date.now() - graphStart,
    error: `Loop reached maximum iterations (${maxIterations}) without the condition becoming false.`,
  };
}

// ---------------------------------------------------------------------------
// Condition evaluator
// ---------------------------------------------------------------------------

const COND_RE = /^(.+?)\s*(==|!=|<=|>=|<|>|contains|exists)\s*(.+)$/;

function evaluateCondition(expression: string, outputs: Map<string, NodeOutput>): boolean {
  const trimmed = expression.trim();

  // Handle bare boolean-like expressions: "true", "false", "1", "0".
  if (trimmed === 'true' || trimmed === '1') return true;
  if (trimmed === 'false' || trimmed === '0') return false;

  // Try to interpolate $ references first.
  const interpolated = trimmed.replace(
    /\$([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_.]+)/g,
    (_match, nodeId: string, field: string) => {
      const output = outputs.get(nodeId);
      if (!output || output.status !== 'ok') return 'undefined';
      const value = getNestedValue(output.value, field);
      return String(value ?? 'undefined');
    },
  );

  // Try structured comparison.
  const match = interpolated.match(COND_RE);
  if (!match) {
    // If it's a simple reference that resolved to a truthy/falsy value.
    return (
      !!interpolated &&
      interpolated !== 'undefined' &&
      interpolated !== '0' &&
      interpolated !== 'false'
    );
  }

  const left = parseValue(match[1].trim());
  const op = match[2];
  const right = parseValue(match[3].trim());

  switch (op) {
    case '==':
      return left === right;
    case '!=':
      return left !== right;
    case '<':
      return Number(left) < Number(right);
    case '>':
      return Number(left) > Number(right);
    case '<=':
      return Number(left) <= Number(right);
    case '>=':
      return Number(left) >= Number(right);
    case 'contains':
      return String(left).includes(String(right));
    case 'exists':
      return left !== undefined && left !== null && left !== 'undefined';
    default:
      return false;
  }
}

function getNestedValue(obj: unknown, path: string): unknown {
  const parts = path.split('.');
  let current: unknown = obj;
  for (const part of parts) {
    if (current == null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function parseValue(raw: string): unknown {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null') return null;
  if (raw === 'undefined') return undefined;
  if (raw.startsWith('"') && raw.endsWith('"')) return raw.slice(1, -1);
  const num = Number(raw);
  if (!isNaN(num) && raw !== '') return num;
  return raw;
}
