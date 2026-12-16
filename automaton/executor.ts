/**
 * Graph executor — runs a WorkflowGraph to completion, emitting
 * GraphEvents as it progresses.
 *
 * The executor is a pure async generator. It does not perform I/O.
 * Side effects (LLM calls, tool dispatches, code execution) are
 * delegated to the NodeTypeRegistry handlers, which are injected
 * by the caller.
 *
 * Design: executeGraph() returns an AsyncIterable<GraphEvent> so
 * React can `for await` inside a useEffect without a callback layer.
 */

import type {
  WorkflowGraph,
  WorkflowNode,
  NodeOutput,
  NodeHandlerContext,
  GraphEvent,
} from './schema';
import type { NodeTypeRegistry } from './nodeTypes';
import { topoSort } from './topoSort';
import { NON_IDEMPOTENT_NODE_KINDS } from './schema';
import { validateGraph } from './validate';
import { interpolate } from './interpolate';
import { generateId } from './id';
import { createAttentionPublisher } from './attention';
import type { AttentionContext } from './attention';

// ---------------------------------------------------------------------------
// Execution options
// ---------------------------------------------------------------------------

export interface ExecuteGraphOptions {
  /** The node type registry with handlers for every node kind. */
  registry: NodeTypeRegistry;
  /** Optional run id. If omitted, one is generated. */
  runId?: string;
  /**
   * Initial outputs to seed the context with. Useful for providing
   * input node values without executing the input nodes.
   */
  seedOutputs?: Map<string, NodeOutput>;
  /**
   * Vault entries to make available for $vault.X interpolation.
   * Key = vault entry name, value = entry value.
   */
  vault?: ReadonlyMap<string, string>;
  /**
   * Dry-run mode: when true, network-calling nodes (http, rss, email)
   * return fixture data instead of making real requests. The run is
   * marked trigger_kind = 'dry-run' in persistence.
   */
  dryRun?: boolean;
  /**
   * Fixture data for dry-run mode. Key = node id, value = fixture output.
   * If a node id is present, its handler is skipped and the fixture is used.
   */
  fixtures?: ReadonlyMap<string, unknown>;
  /**
   * Node id to suspend at. When the executor reaches this node, it emits
   * a 'graph-finished' event with status 'suspended' and stops execution.
   * Used for approval gates.
   */
  suspendAtNodeId?: string;
  /**
   * Optional abort signal for the whole run. When set, the exponential
   * backoff sleep between retry attempts is raced against this signal so
   * a caller-initiated cancellation can interrupt a pending retry
   * immediately instead of waiting out the full backoff delay.
   */
  signal?: AbortSignal;
  /** ADR-0374 — raw request body supplied to a webhook trigger. */
  webhookBody?: unknown;
  /**
   * Cross-project attention context (ADR-0038 §2, Phase 7.10.4a). The run is
   * keyed by `runId`; nested runs (a sub-workflow, or a `subagent` node's
   * spawn) inherit it through `NodeHandlerContext.attention` with
   * `parentAgentRunId` set to this run. Omit to run silently.
   */
  attention?: AttentionContext;
  /**
   * How long a single node may run before the executor publishes
   * `stalled` (Phase 7.10.4a run-level stall). Defaults to
   * {@link DEFAULT_WORKFLOW_STALL_MS}. Pass `0` to disable (tests that
   * intentionally hang a handler without wanting a stall record).
   */
  stallTimeoutMs?: number;
}

/**
 * Default node-level stall watch for workflow attention (ADR-0038 §2).
 * Matches the OS-notification debounce cadence in ADR-0038 §4 so a stalled
 * workflow badges immediately and notifies after the same window.
 */
export const DEFAULT_WORKFLOW_STALL_MS = 60_000;

/** Trim workflow text to a single readable attention line. */
function summariseWorkflow(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  return `${flat.slice(0, max - 1)}…`;
}

/**
 * Reject as soon as `signal` aborts. Never resolves. Intended to be
 * raced against a real sleep/operation via `Promise.race`.
 */
function abortPromise(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) {
      reject(new Error('Aborted'));
      return;
    }
    signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
  });
}

/**
 * Sleep for `ms` milliseconds, interruptible by an optional abort signal.
 * Resolves to `true` if the sleep ran to completion, or `false` if it was
 * interrupted early by the signal aborting.
 */
async function interruptibleSleep(ms: number, signal?: AbortSignal): Promise<boolean> {
  const sleep = new Promise<boolean>((resolve) => setTimeout(() => resolve(true), ms));
  if (!signal) {
    return sleep;
  }
  try {
    return await Promise.race([sleep, abortPromise(signal)]);
  } catch {
    return false;
  }
}

/**
 * Race a node handler against a stall timer. The timer publishes `stalled`
 * without rejecting the handler — the run keeps going, and the next publish
 * (node exit / crash / completed) overwrites the attention state.
 */
async function withStallWatch<T>(
  work: Promise<T>,
  stallMs: number,
  onStall: () => void,
): Promise<T> {
  if (stallMs <= 0) return work;
  let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    timer = null;
    onStall();
  }, stallMs);
  try {
    return await work;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Error types
// ---------------------------------------------------------------------------

export class GraphValidationError extends Error {
  readonly codes: string[];
  constructor(messages: string[]) {
    super(`Graph validation failed:\n${messages.join('\n')}`);
    this.name = 'GraphValidationError';
    this.codes = messages;
  }
}

export class NodeExecutionError extends Error {
  readonly nodeId: string;
  readonly nodeKind: string;
  constructor(nodeId: string, nodeKind: string, cause: unknown) {
    const msg = cause instanceof Error ? cause.message : String(cause);
    super(`Node "${nodeId}" (${nodeKind}) failed: ${msg}`);
    this.name = 'NodeExecutionError';
    this.nodeId = nodeId;
    this.nodeKind = nodeKind;
  }
}

// ---------------------------------------------------------------------------
// executeGraph
// ---------------------------------------------------------------------------

/**
 * Execute a WorkflowGraph, yielding GraphEvents as nodes start, finish,
 * and as the graph completes.
 *
 * The caller is responsible for consuming the iterable. If the caller
 * discards the generator mid-run, execution stops (no orphaned work).
 *
 * @param graph   The workflow graph to execute.
 * @param options Execution options including the node type registry.
 */
export async function* executeGraph(
  graph: WorkflowGraph,
  options: ExecuteGraphOptions,
): AsyncIterable<GraphEvent> {
  const { registry, runId = generateId() } = options;
  const outputs = new Map<string, NodeOutput>(options.seedOutputs);
  const vault = options.vault;
  const graphStart = Date.now();
  const stallTimeoutMs =
    options.stallTimeoutMs === undefined ? DEFAULT_WORKFLOW_STALL_MS : options.stallTimeoutMs;

  // ADR-0038 §2 — the workflow run announces itself so a run in project B can
  // badge project B while the user works in project A.
  const publisher = createAttentionPublisher({
    kind: 'workflow_run',
    agentRunId: runId,
    ...(options.attention !== undefined ? { context: options.attention } : {}),
  });
  /** Context handed to handlers so a nested run parents itself correctly. */
  const nestedAttention: AttentionContext | undefined =
    options.attention === undefined ? undefined : { ...options.attention, parentAgentRunId: runId };

  const publishCrash = (error: string): void => {
    publisher.publish('crashed', `Workflow "${graph.name}" failed: ${summariseWorkflow(error)}`, {
      kind: 'workflow-crashed',
      payload: { runId, error: summariseWorkflow(error) },
      timestamp: Date.now(),
    });
  };

  publisher.publish('running', `Workflow "${graph.name}" started`, {
    kind: 'workflow-started',
    payload: { runId, nodes: graph.nodes.length },
    timestamp: graphStart,
  });

  // Validate.
  const fixtureNodeIds =
    options.dryRun && options.fixtures !== undefined ? new Set(options.fixtures.keys()) : undefined;
  const validationErrors = validateGraph(graph, registry, fixtureNodeIds);
  if (validationErrors.length > 0) {
    const error = `Validation failed: ${validationErrors.map((e) => e.message).join('; ')}`;
    publishCrash(error);
    yield {
      type: 'graph-finished',
      runId,
      status: 'error',
      totalDurationMs: 0,
      error,
    };
    return;
  }

  // Topological sort.
  const topo = topoSort(graph);
  if (topo.error) {
    publishCrash(topo.error.message);
    yield {
      type: 'graph-finished',
      runId,
      status: 'error',
      totalDurationMs: 0,
      error: topo.error.message,
    };
    return;
  }

  // Build a lookup map for fast node access.
  const nodeById = new Map<string, WorkflowNode>();
  for (const node of graph.nodes) {
    nodeById.set(node.id, node);
  }

  // Build a map of nodeId → set of sourceHandle values that should be
  // followed. For branch nodes, downstream edges have sourceHandle
  // "true" or "false". The executor only follows edges whose handle
  // matches the branch result.
  const edgesBySource = new Map<string, typeof graph.edges>();
  for (const edge of graph.edges) {
    const list = edgesBySource.get(edge.source) ?? [];
    list.push(edge);
    edgesBySource.set(edge.source, list);
  }

  // Execute nodes in topo order.
  for (const nodeId of topo.order) {
    const node = nodeById.get(nodeId);
    if (!node) continue;

    // ADR-0374 — a Stop is a node boundary, not a hint to the retry sleep.
    // Never start another node after the caller aborted the run.
    if (options.signal?.aborted) {
      publisher.publish('completed', `Workflow "${graph.name}" stopped by user`, {
        kind: 'workflow-stopped',
        payload: { runId, nodeId },
        timestamp: Date.now(),
      });
      yield {
        type: 'graph-finished',
        runId,
        status: 'error',
        totalDurationMs: Date.now() - graphStart,
        error: 'Stopped by user.',
      };
      return;
    }

    // Suspend gate: stop execution at the specified node.
    if (options.suspendAtNodeId === nodeId) {
      // A suspended run is parked on a human decision — ADR-0038's
      // `WorkflowQuestion` case in this codebase's vocabulary.
      publisher.publish(
        'awaiting_user_input',
        `Workflow "${graph.name}" is waiting at "${node.label || nodeId}"`,
        {
          kind: 'workflow-suspended',
          payload: { runId, nodeId },
          timestamp: Date.now(),
        },
      );
      yield {
        type: 'graph-finished',
        runId,
        status: 'suspended',
        totalDurationMs: Date.now() - graphStart,
        error: `Suspended at node "${nodeId}".`,
      };
      return;
    }

    // Dry-run: use fixture if available.
    const fixture = options.fixtures?.get(nodeId);
    if (options.dryRun && fixture !== undefined) {
      outputs.set(nodeId, { value: fixture, status: 'ok' });
      yield {
        type: 'node-finished',
        runId,
        nodeId,
        status: 'ok',
        output: fixture,
        durationMs: 0,
      };
      continue;
    }

    const nodeType = registry.get(node.kind);
    if (!nodeType) {
      publishCrash(`Node "${nodeId}" (${node.kind}) has no handler.`);
      yield {
        type: 'node-finished',
        runId,
        nodeId,
        status: 'error',
        output: null,
        durationMs: 0,
        error: `No handler registered for kind "${node.kind}".`,
      };
      yield {
        type: 'graph-finished',
        runId,
        status: 'error',
        totalDurationMs: Date.now() - graphStart,
        error: `Node "${nodeId}" (${node.kind}) has no handler.`,
      };
      return;
    }

    // Build the context for this node.
    const context: NodeHandlerContext = {
      outputs,
      node,
      runId,
      interpolate: (template: string) => interpolate(template, outputs, vault),
      graph,
      // ADR-0080: expose dry-run to handlers so side-effecting nodes (rss,
      // email, git-event, fs-watch, http) mock their external call instead of
      // firing it when no explicit fixture was supplied. Without this a "dry
      // run" sent real HTTP / email.
      dryRun: options.dryRun === true,
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
      ...(options.webhookBody !== undefined ? { webhookBody: options.webhookBody } : {}),
      // ADR-0038 §2 — handlers that spawn their own agent run (the `subagent`
      // node) publish against this context so the record is parented to the
      // workflow run instead of floating unattached.
      ...(nestedAttention !== undefined ? { attention: nestedAttention } : {}),
    };

    // Retry configuration. Non-idempotent nodes (side-effecting handlers
    // such as HTTP POST or email-send, opted out via `idempotent: false`)
    // must never be retried automatically — a retry could double the
    // side effect — so their effective maxAttempts is forced to 1.
    const retry = node.retry;
    const retryIsSafe = retry?.idempotent ?? !NON_IDEMPOTENT_NODE_KINDS.has(node.kind);
    const maxAttempts = retryIsSafe ? (retry?.maxAttempts ?? 1) : 1;
    const backoffMs = retry?.backoffMs ?? 1000;
    const backoffFactor = retry?.backoffFactor ?? 2;
    const onError = node.onError ?? 'halt';

    // Node enter. An `approval` node blocks on a binary user decision, which
    // is ADR-0038's `awaiting_permission`; every other node is work in
    // progress. (ADR-0038 names these `WorkflowPermission` / `WorkflowQuestion`;
    // this codebase's node kinds are `approval` and the suspend gate above.)
    if (node.kind === 'approval') {
      const prompt = (node.config as { prompt?: unknown }).prompt;
      publisher.publish(
        'awaiting_permission',
        `Workflow "${graph.name}" needs approval: ${summariseWorkflow(
          typeof prompt === 'string' ? context.interpolate(prompt) : (node.label ?? nodeId),
        )}`,
        {
          kind: 'workflow-approval',
          payload: { runId, nodeId },
          timestamp: Date.now(),
        },
      );
    } else {
      publisher.publish('running', `Workflow "${graph.name}": ${node.label || nodeId}`, {
        kind: 'workflow-node-started',
        payload: { runId, nodeId, nodeKind: node.kind },
        timestamp: Date.now(),
      });
    }

    yield { type: 'node-started', runId, nodeId, startedAt: Date.now() };
    const nodeStart = Date.now();
    let lastError: unknown;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempt > 0) {
        // Wait with exponential backoff before retrying, interruptible by
        // the caller's abort signal so a cancelled run doesn't sit idle
        // for the full backoff delay. If the signal aborts mid-sleep,
        // stop retrying immediately rather than proceeding to another
        // (unwanted) attempt.
        const delay = backoffMs * Math.pow(backoffFactor, attempt - 1);
        const completedSleep = await interruptibleSleep(delay, options.signal);
        if (!completedSleep) {
          lastError = new Error('Aborted');
          break;
        }
      }

      try {
        const result = await withStallWatch(nodeType.handler(node, context), stallTimeoutMs, () => {
          publisher.publish(
            'stalled',
            `Workflow "${graph.name}" stalled on "${node.label || nodeId}"`,
            {
              kind: 'workflow-stalled',
              payload: { runId, nodeId, nodeKind: node.kind, stallTimeoutMs },
              timestamp: Date.now(),
            },
          );
        });
        const durationMs = Date.now() - nodeStart;
        outputs.set(nodeId, { value: result.output, status: 'ok' });

        // Node exit — clears an `awaiting_permission` / `stalled` record once
        // the node finishes, so the badge does not outlive the hang.
        publisher.publish('running', `Workflow "${graph.name}": ${node.label || nodeId} done`, {
          kind: 'workflow-node-finished',
          payload: { runId, nodeId, nodeKind: node.kind },
          timestamp: Date.now(),
        });

        yield {
          type: 'node-finished',
          runId,
          nodeId,
          status: 'ok',
          output: result.output,
          durationMs,
          retryCount: attempt,
        };
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
        if (attempt < maxAttempts - 1) {
          // Will retry — continue to next iteration.
          continue;
        }
      }
    }

    if (lastError) {
      const durationMs = Date.now() - nodeStart;
      const aborted = options.signal?.aborted === true;
      const errorMsg = aborted
        ? 'Stopped by user.'
        : lastError instanceof Error
          ? lastError.message
          : String(lastError);
      outputs.set(nodeId, { value: null, status: 'error' });

      yield {
        type: 'node-finished',
        runId,
        nodeId,
        status: 'error',
        output: null,
        durationMs,
        error: errorMsg,
        retryCount: maxAttempts - 1,
      };

      if (aborted) {
        publisher.publish('completed', `Workflow "${graph.name}" stopped by user`, {
          kind: 'workflow-stopped',
          payload: { runId, nodeId },
          timestamp: Date.now(),
        });
        yield {
          type: 'graph-finished',
          runId,
          status: 'error',
          totalDurationMs: Date.now() - graphStart,
          error: 'Stopped by user.',
        };
        return;
      }

      if (onError === 'halt') {
        publishCrash(`Node "${nodeId}" (${node.kind}) failed: ${errorMsg}`);
        yield {
          type: 'graph-finished',
          runId,
          status: 'error',
          totalDurationMs: Date.now() - graphStart,
          error: `Node "${nodeId}" (${node.kind}) failed: ${errorMsg}`,
        };
        return;
      }
      // onError === 'continue': mark as error but keep going.
    }

    // ADR-0374 — the handler may have finished after the caller pressed Stop.
    // Record its real result above, then stop before the next node.
    if (options.signal?.aborted) {
      publisher.publish('completed', `Workflow "${graph.name}" stopped by user`, {
        kind: 'workflow-stopped',
        payload: { runId, nodeId },
        timestamp: Date.now(),
      });
      yield {
        type: 'graph-finished',
        runId,
        status: 'error',
        totalDurationMs: Date.now() - graphStart,
        error: 'Stopped by user.',
      };
      return;
    }

    // Branch pruning: if this is a branch node, only follow edges
    // whose sourceHandle matches the branch result.
    if (node.kind === 'branch') {
      const branchResult = outputs.get(nodeId)?.value as { result: boolean } | undefined;
      const activeHandle = branchResult?.result === true ? 'true' : 'false';
      const downstreamEdges = edgesBySource.get(nodeId) ?? [];
      for (const edge of downstreamEdges) {
        if (edge.sourceHandle && edge.sourceHandle !== activeHandle) {
          // Mark the skipped target as "skipped" in outputs so downstream
          // nodes that reference it get an error rather than hanging.
          const targetNode = nodeById.get(edge.target);
          if (targetNode && !outputs.has(edge.target)) {
            outputs.set(edge.target, {
              value: null,
              status: 'error',
            });
          }
        }
      }
    }
  }

  publisher.publish('completed', `Workflow "${graph.name}" finished`, {
    kind: 'workflow-completed',
    payload: { runId, nodes: graph.nodes.length },
    timestamp: Date.now(),
  });

  yield {
    type: 'graph-finished',
    runId,
    status: 'ok',
    totalDurationMs: Date.now() - graphStart,
  };
}

// ---------------------------------------------------------------------------
// Synchronous collect helper (for tests and simple callers)
// ---------------------------------------------------------------------------

/**
 * Execute a graph and collect all events into an array.
 * Useful for tests that do not need streaming.
 */
export async function executeGraphCollect(
  graph: WorkflowGraph,
  options: ExecuteGraphOptions,
): Promise<GraphEvent[]> {
  const events: GraphEvent[] = [];
  for await (const event of executeGraph(graph, options)) {
    events.push(event);
  }
  return events;
}
