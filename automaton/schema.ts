/**
 * Workflow graph schema — the canonical type definitions for Automaton.
 *
 * Every node has a discriminant `kind` that narrows its `config` to a
 * type-specific shape. The executor, the editor, and the presets all
 * reference these types.
 */

import type { AttentionContext } from './attention';

// ---------------------------------------------------------------------------
// Node kinds and config shapes
// ---------------------------------------------------------------------------

export type NodeKind =
  | 'trigger'
  | 'input'
  | 'llm'
  | 'tool'
  | 'branch'
  | 'loop'
  | 'merge'
  | 'code'
  | 'subagent'
  | 'output'
  | 'http'
  | 'rss'
  | 'email'
  | 'fs-watch'
  | 'git-event'
  | 'approval'
  | 'moirai_advance'
  | 'memory_write';

/**
 * ADR-0374 — nodes whose handler can act on the world. Automatic retries are
 * disabled unless the author explicitly marks the node `idempotent: true`.
 */
export const NON_IDEMPOTENT_NODE_KINDS: ReadonlySet<NodeKind> = new Set<NodeKind>([
  'tool',
  'http',
  'email',
  'code',
  'subagent',
  'loop',
  'memory_write',
  'moirai_advance',
]);

export interface TriggerConfig {
  /** Trigger kind — determines when the workflow fires. */
  triggerKind?: 'manual' | 'scheduled' | 'webhook';
  /** Cron expression (e.g. "0 9 * * 1-5"). Required when triggerKind = 'scheduled'. */
  schedule?: string;
  /** Path for webhook triggers. Required when triggerKind = 'webhook'. */
  webhookPath?: string;
  /** Scheduled workflow ID in the scheduler DB (set by the backend after registration). */
  scheduledId?: string;
  /** Whether the scheduled workflow is enabled (default true). */
  enabled?: boolean;
  /** Next run timestamp (unix ms, computed by the backend). */
  nextRunAt?: number;
}

export interface InputConfig {
  /** Variable name exposed to downstream nodes. */
  name: string;
  /** Expected type of the input value. */
  type: 'text' | 'number' | 'json';
  /** Default value if none is provided at runtime. */
  defaultValue?: string;
}

export interface LlmConfig {
  /** Provider id (e.g. "anthropic", "openai"). */
  providerId: string;
  /** Model id (e.g. "example/model-19"). */
  modelId: string;
  /** System prompt. Supports $nodeId.field interpolation. */
  systemPrompt?: string;
  /** User prompt. Supports $nodeId.field interpolation. */
  prompt: string;
  /** Sampling temperature. 0–2. */
  temperature?: number;
  /** Maximum output tokens. */
  maxTokens?: number;
}

export interface ToolConfig {
  /** Name of the registered tool (e.g. "read", "bash"). */
  toolName: string;
  /** JSON string template for the tool input. Supports $nodeId.field interpolation. */
  inputTemplate: string;
}

export interface BranchConfig {
  /**
   * Expression evaluated against merged upstream inputs.
   * Grammar: `lhs OP rhs` where OP ∈ {==, !=, <, >, <=, >=, contains, exists}.
   * lhs / rhs are $nodeId.field references or string/number literals.
   */
  expression: string;
}

export interface LoopConfig {
  /** Condition expression (same grammar as BranchConfig.expression). */
  condition: string;
  /** Maximum iterations before forced exit. */
  maxIterations: number;
}

export interface MergeConfig {
  /** How to combine inputs from multiple upstream nodes. */
  strategy: 'first' | 'all' | 'concat';
}

export interface CodeConfig {
  /** Runtime language. */
  language: 'js' | 'python';
  /** Source code. Supports $nodeId.field interpolation. */
  source: string;
  /** Maximum execution time in milliseconds. Defaults to 5000. */
  timeoutMs?: number;
  /** Maximum heap memory in bytes. Defaults to 16 MB. */
  memoryLimitBytes?: number;
}

export interface SubagentConfig {
  /** Name of the registered subagent (e.g. "explorer", "verifier"). */
  subagentName: string;
  /** Task template. Supports $nodeId.field interpolation. */
  taskTemplate: string;
}

export interface OutputConfig {
  /** How to format the final output for display. */
  format: 'text' | 'json' | 'markdown';
  /** Optional label shown above the output in the UI. */
  displayLabel?: string;
}

/**
 * Retry configuration for a node. When the node handler throws, the
 * executor retries up to `maxAttempts` times with exponential backoff.
 */
export interface RetryConfig {
  /** Maximum number of attempts (including the first). Default 1 (no retry). */
  maxAttempts?: number;
  /** Initial backoff delay in milliseconds. Default 1000. */
  backoffMs?: number;
  /** Multiplier applied to backoff on each subsequent attempt. Default 2. */
  backoffFactor?: number;
  /** Which error types trigger a retry. Default "all". */
  on?: 'all' | 'network' | 'timeout';
  /**
   * Whether the node's handler is safe to run more than once with the
   * same effect (default `true`, for backward compatibility). Node
   * authors should set `idempotent: false` for side-effecting nodes
   * (HTTP POST, email-send) to opt out of automatic retry.
   */
  idempotent?: boolean;
}

export interface HttpConfig {
  /** HTTP method. */
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Request URL. Supports $nodeId.field and $vault.X interpolation. */
  url: string;
  /** JSON object of headers. Supports $vault.X interpolation. */
  headers?: string;
  /** Request body (for POST/PUT/PATCH). Supports $vault.X interpolation. */
  body?: string;
  /** Response timeout in seconds. */
  timeoutSecs?: number;
}

export interface RssConfig {
  /** RSS/Atom feed URL. Supports $vault.X interpolation. */
  url: string;
  /** Maximum number of items to return. */
  maxItems?: number;
}

export interface EmailConfig {
  /** Recipient address. Supports $vault.X interpolation. */
  to: string;
  /** Subject line. Supports $nodeId.field interpolation. */
  subject: string;
  /** Body content. Supports $nodeId.field interpolation. */
  body: string;
  /** Content type: plain text or HTML. */
  contentType?: 'text' | 'html';
}

export interface FsWatchConfig {
  /** Directory path to watch. */
  path: string;
  /** File pattern glob (e.g. "*.ts"). */
  pattern?: string;
  /** Which filesystem events to listen for. */
  events: Array<'create' | 'modify' | 'delete'>;
}

export interface GitEventConfig {
  /** Which git event types to listen for. */
  eventTypes: Array<'push' | 'pull_request' | 'issue'>;
  /** Repository path (optional, defaults to current project). */
  repoPath?: string;
}

export interface ApprovalConfig {
  /** Prompt message shown to the user. */
  prompt: string;
  /** Default action if the approval times out. */
  defaultAction?: 'approve' | 'reject';
  /** Timeout in seconds before the default action is taken. */
  timeoutSecs?: number;
}

export interface MoiraiAdvanceConfig {
  /** Milestone title to advance (case-insensitive match). */
  milestoneTitle?: string;
  /** Optional specific task title. If omitted, the first uncompleted task is advanced. */
  taskTitle?: string;
}

export interface MemoryWriteConfig {
  /** Content to write (supports $nodeId.field interpolation). */
  content?: string;
  /** Optional memory kind. Defaults to 'workflow_output'. */
  memoryKind?: string;
}

export type NodeConfigMap = {
  trigger: TriggerConfig;
  input: InputConfig;
  llm: LlmConfig;
  tool: ToolConfig;
  branch: BranchConfig;
  loop: LoopConfig;
  merge: MergeConfig;
  code: CodeConfig;
  subagent: SubagentConfig;
  output: OutputConfig;
  http: HttpConfig;
  rss: RssConfig;
  email: EmailConfig;
  'fs-watch': FsWatchConfig;
  'git-event': GitEventConfig;
  approval: ApprovalConfig;
  moirai_advance: MoiraiAdvanceConfig;
  memory_write: MemoryWriteConfig;
};

// ---------------------------------------------------------------------------
// WorkflowNode
// ---------------------------------------------------------------------------

export type NodeConfig =
  | TriggerConfig
  | InputConfig
  | LlmConfig
  | ToolConfig
  | BranchConfig
  | LoopConfig
  | MergeConfig
  | CodeConfig
  | SubagentConfig
  | OutputConfig
  | HttpConfig
  | RssConfig
  | EmailConfig
  | FsWatchConfig
  | GitEventConfig
  | ApprovalConfig
  | MoiraiAdvanceConfig
  | MemoryWriteConfig;

export interface WorkflowNode {
  /** Unique identifier (e.g. "n1", "llm-summarise"). */
  id: string;
  /** Node kind discriminant. */
  kind: NodeKind;
  /** Human-readable label rendered inside the node. */
  label: string;
  /** Position in the graph canvas (pixels). */
  position: { x: number; y: number };
  /** Kind-specific configuration. Narrow via kind. */
  config: NodeConfig;
  /** Optional retry policy for this node. */
  retry?: RetryConfig;
  /** Error policy: halt (default) stops the run, continue skips this node's output. */
  onError?: 'halt' | 'continue';
  /**
   * Step 64.25 — the author's note on this node. Documentation only: never
   * executed, interpolated or sent to a model.
   */
  note?: string;
}

// ---------------------------------------------------------------------------
// WorkflowEdge
// ---------------------------------------------------------------------------

export interface WorkflowEdge {
  /** Unique identifier (e.g. "e1"). */
  id: string;
  /** Source node id. */
  source: string;
  /**
   * Optional output handle on the source node.
   * Branch nodes emit "true" / "false". Loop nodes emit "body" / "exit".
   * If omitted, the edge uses the default (unconditional) output.
   */
  sourceHandle?: string;
  /** Target node id. */
  target: string;
}

// ---------------------------------------------------------------------------
// WorkflowGraph
// ---------------------------------------------------------------------------

export interface WorkflowGraph {
  /** Schema version. Current: 2. */
  version: 2;
  /** Human-readable workflow name. */
  name: string;
  /** All nodes in the graph. */
  nodes: WorkflowNode[];
  /** All edges in the graph. */
  edges: WorkflowEdge[];
}

// ---------------------------------------------------------------------------
// Node result and execution events
// ---------------------------------------------------------------------------

/** The output produced by a node handler. */
export interface NodeResult {
  /** Arbitrary output value, available to downstream nodes via $nodeId.field. */
  output: unknown;
  /** Optional token usage for LLM / subagent nodes. */
  usage?: { prompt: number; completion: number; total: number };
  /** Optional wall-clock execution time in milliseconds. */
  durationMs?: number;
}

/** Events emitted by the executor as the graph runs. */
export type GraphEvent =
  | {
      type: 'node-started';
      runId: string;
      nodeId: string;
      startedAt: number;
    }
  | {
      type: 'node-finished';
      runId: string;
      nodeId: string;
      status: 'ok' | 'error';
      output: unknown;
      durationMs: number;
      error?: string;
      /** Number of retries before this result (0 = first attempt). */
      retryCount?: number;
    }
  | {
      type: 'graph-finished';
      runId: string;
      status: 'ok' | 'error' | 'suspended';
      totalDurationMs: number;
      error?: string;
    };

// ---------------------------------------------------------------------------
// Execution context (injected by the caller)
// ---------------------------------------------------------------------------

/** Shape of each node's resolved output in the executor's output map. */
export interface NodeOutput {
  /** The value produced by the handler. */
  value: unknown;
  /** Whether this node succeeded. */
  status: 'ok' | 'error';
}

/**
 * Context passed to a node handler at invocation time.
 * The executor builds this; the handler reads it.
 */
export interface NodeHandlerContext {
  /** Resolved outputs of all upstream nodes. Key = nodeId. */
  readonly outputs: ReadonlyMap<string, NodeOutput>;
  /** The node being executed. */
  readonly node: WorkflowNode;
  /** The run id. */
  readonly runId: string;
  /**
   * Interpolate $nodeId.field or ${nodeId.field} in a string against
   * the current outputs map.
   */
  interpolate(template: string): string;
  /**
   * The full graph being executed. Available to handlers that need to
   * inspect or re-execute subgraphs (e.g. the loop node body).
   */
  readonly graph?: WorkflowGraph;
  /**
   * ADR-0080: true when the run is a dry run. Side-effecting handlers (rss,
   * email, git-event, fs-watch, http) must not perform their real external
   * call when this is set and no explicit fixture was provided — they return a
   * synthetic mock result instead. Defaults to falsy for the many pure
   * handlers and for callers that never dry-run.
   */
  readonly dryRun?: boolean;
  /**
   * ADR-0374 — the caller's abort signal. Handlers that can cooperate with a
   * Stop (network calls, long subprocesses) should observe it. The executor
   * checks it at every node boundary, so a stop never starts another node even
   * when the current handler cannot be interrupted.
   */
  readonly signal?: AbortSignal;
  /** ADR-0374 — the raw request body for a webhook-triggered run. */
  readonly webhookBody?: unknown;
  /**
   * ADR-0038 §2 — attention context for runs this node spawns (the `subagent`
   * node). Already carries `parentAgentRunId: runId`, so a handler passes it
   * straight through and the nested record parents itself to the workflow run.
   * Absent when the host did not wire attention.
   */
  readonly attention?: AttentionContext;
}
