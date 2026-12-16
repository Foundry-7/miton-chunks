/**
 * Node type definitions and a registry that maps NodeKind to its handler
 * and UI metadata.
 *
 * The default registry ships pure handlers for trigger, input, branch,
 * merge, and output. Stub handlers (throwing "not-implemented") are
 * registered for llm, tool, loop, code, and subagent — the desktop app
 * supplies real handlers at executor time.
 */

import type {
  NodeKind,
  WorkflowNode,
  NodeResult,
  NodeHandlerContext,
  HttpConfig,
  RssConfig,
  EmailConfig,
  ApprovalConfig,
} from './schema';

// ---------------------------------------------------------------------------
// Config field descriptors — drives the property panel UI
// ---------------------------------------------------------------------------

export type FieldType = 'text' | 'textarea' | 'number' | 'select' | 'cron' | 'code';

export interface ConfigFieldDescriptor {
  /** Key inside the node's config object. */
  key: string;
  /** Display label. */
  label: string;
  /** Field type. */
  type: FieldType;
  /** Placeholder text. */
  placeholder?: string;
  /** Whether the field is required. */
  required?: boolean;
  /** Options for "select" fields. */
  options?: { value: string; label: string }[];
  /** Default value. */
  defaultValue?: unknown;
}

// ---------------------------------------------------------------------------
// Node type definition
// ---------------------------------------------------------------------------

export interface NodeTypeDefinition {
  /** The node kind this definition applies to. */
  kind: NodeKind;
  /** Display label for the node palette. */
  label: string;
  /** Lucide icon name. */
  icon: string;
  /** Default label when creating a new node of this kind. */
  defaultLabel: string;
  /** Config fields displayed in the property panel. */
  configFields: ConfigFieldDescriptor[];
  /** Handles exposed by this node kind. */
  handles: NodeHandleDescriptor[];
  /**
   * The handler function. Receives the node and the execution context.
   * Returns a NodeResult or throws.
   */
  handler: (node: WorkflowNode, context: NodeHandlerContext) => Promise<NodeResult>;
}

/** Descriptor for an input or output handle on a node. */
export interface NodeHandleDescriptor {
  /** Handle id (e.g. "default", "true", "false", "body", "exit"). */
  id: string;
  /** Whether this is an input or output handle. */
  type: 'input' | 'output';
  /** Label shown near the handle. */
  label: string;
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

export class NodeTypeRegistry {
  private readonly types = new Map<NodeKind, NodeTypeDefinition>();

  register(definition: NodeTypeDefinition): void {
    this.types.set(definition.kind, definition);
  }

  get(kind: NodeKind): NodeTypeDefinition | undefined {
    return this.types.get(kind);
  }

  has(kind: NodeKind): boolean {
    return this.types.has(kind);
  }

  all(): NodeTypeDefinition[] {
    return [...this.types.values()];
  }

  getKinds(): NodeKind[] {
    return [...this.types.keys()];
  }
}

// ---------------------------------------------------------------------------
// Default handlers — pure logic, no I/O
// ---------------------------------------------------------------------------

async function manualTriggerHandler(
  _node: WorkflowNode,
  _ctx: NodeHandlerContext,
): Promise<NodeResult> {
  return { output: { triggered: true, at: Date.now(), kind: 'manual' } };
}

async function scheduledTriggerHandler(
  _node: WorkflowNode,
  _ctx: NodeHandlerContext,
): Promise<NodeResult> {
  const cfg = _node.config as { schedule?: string };
  return {
    output: {
      triggered: true,
      at: Date.now(),
      kind: 'scheduled',
      schedule: cfg.schedule,
    },
  };
}

async function webhookTriggerHandler(
  _node: WorkflowNode,
  ctx: NodeHandlerContext,
): Promise<NodeResult> {
  return {
    output: {
      triggered: true,
      at: Date.now(),
      kind: 'webhook',
      body: ctx.webhookBody,
    },
  };
}

async function triggerHandler(node: WorkflowNode, ctx: NodeHandlerContext): Promise<NodeResult> {
  const triggerKind = (node.config as { triggerKind?: string }).triggerKind;
  if (triggerKind === 'scheduled') return scheduledTriggerHandler(node, ctx);
  if (triggerKind === 'webhook') return webhookTriggerHandler(node, ctx);
  return manualTriggerHandler(node, ctx);
}

export { scheduledTriggerHandler, webhookTriggerHandler };

async function inputHandler(node: WorkflowNode, _ctx: NodeHandlerContext): Promise<NodeResult> {
  const cfg = node.config as { defaultValue?: string; name: string };
  return { output: { value: cfg.defaultValue ?? '', name: cfg.name } };
}

async function branchHandler(node: WorkflowNode, ctx: NodeHandlerContext): Promise<NodeResult> {
  const cfg = node.config as { expression: string };
  const evaluated = evaluateExpression(cfg.expression, ctx);
  return { output: { result: evaluated } };
}

function outputInputValues(ctx: NodeHandlerContext): unknown[] {
  const incomingNodeIds = ctx.graph?.edges
    .filter((edge) => edge.target === ctx.node.id)
    .map((edge) => edge.source);

  if (incomingNodeIds === undefined) {
    // Keep the handler useful to callers that execute a node without a graph.
    return [...ctx.outputs.values()].map((output) => output.value);
  }

  return [...new Set(incomingNodeIds)].flatMap((nodeId) => {
    const output = ctx.outputs.get(nodeId);
    return output === undefined ? [] : [output.value];
  });
}

async function mergeHandler(node: WorkflowNode, ctx: NodeHandlerContext): Promise<NodeResult> {
  const cfg = node.config as { strategy: 'first' | 'all' | 'concat' };
  const values = outputInputValues(ctx);

  switch (cfg.strategy) {
    case 'first':
      return { output: values[0] ?? null };
    case 'all':
      return { output: values };
    case 'concat': {
      const flat = values.flatMap((v) => (Array.isArray(v) ? v : [v]));
      return { output: flat };
    }
  }
}

function formatOutputText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value !== 'object') return String(value);
  return JSON.stringify(value, null, 2) ?? '';
}

async function outputHandler(node: WorkflowNode, ctx: NodeHandlerContext): Promise<NodeResult> {
  const cfg = node.config as { format: 'text' | 'json' | 'markdown' };
  const values = outputInputValues(ctx);
  const merged = values.length === 1 ? values[0] : values;

  switch (cfg.format) {
    case 'json':
      return { output: typeof merged === 'string' ? merged : JSON.stringify(merged, null, 2) };
    case 'markdown':
      return { output: values.map(formatOutputText).filter(Boolean).join('\n\n') };
    case 'text':
    default:
      return { output: values.map(formatOutputText).filter(Boolean).join('\n\n') };
  }
}

async function httpHandler(node: WorkflowNode, ctx: NodeHandlerContext): Promise<NodeResult> {
  const cfg = node.config as HttpConfig;
  const url = ctx.interpolate(cfg.url);
  const method = cfg.method ?? 'GET';
  const headers = cfg.headers ? JSON.parse(ctx.interpolate(cfg.headers)) : undefined;
  const body = cfg.body ? ctx.interpolate(cfg.body) : undefined;
  return {
    output: {
      http: true,
      method,
      url,
      headers,
      body,
      timeoutSecs: cfg.timeoutSecs ?? 30,
    },
  };
}

async function rssHandler(node: WorkflowNode, ctx: NodeHandlerContext): Promise<NodeResult> {
  const cfg = node.config as RssConfig;
  const url = ctx.interpolate(cfg.url);
  return {
    output: {
      rss: true,
      url,
      maxItems: cfg.maxItems ?? 10,
    },
  };
}

async function emailHandler(node: WorkflowNode, ctx: NodeHandlerContext): Promise<NodeResult> {
  const cfg = node.config as EmailConfig;
  return {
    output: {
      email: true,
      to: ctx.interpolate(cfg.to),
      subject: ctx.interpolate(cfg.subject),
      body: ctx.interpolate(cfg.body),
      contentType: cfg.contentType ?? 'text',
    },
  };
}

async function fsWatchHandler(_node: WorkflowNode, _ctx: NodeHandlerContext): Promise<NodeResult> {
  return { output: { fsWatch: true, triggered: true, at: Date.now() } };
}

async function gitEventHandler(_node: WorkflowNode, _ctx: NodeHandlerContext): Promise<NodeResult> {
  return { output: { gitEvent: true, triggered: true, at: Date.now() } };
}

async function approvalHandler(node: WorkflowNode, _ctx: NodeHandlerContext): Promise<NodeResult> {
  const cfg = node.config as ApprovalConfig;
  return {
    output: {
      approval: true,
      prompt: cfg.prompt,
      defaultAction: cfg.defaultAction ?? 'reject',
      timeoutSecs: cfg.timeoutSecs ?? 300,
    },
  };
}

// ---------------------------------------------------------------------------
// Stub handlers — throw not-implemented, wired in by the desktop app
// ---------------------------------------------------------------------------

function stubHandler(kind: NodeKind) {
  return async (node: WorkflowNode, ctx: NodeHandlerContext): Promise<NodeResult> => {
    if (ctx.dryRun) {
      return {
        output: {
          dryRun: true,
          kind,
          nodeId: node.id,
          config: node.config,
        },
      };
    }
    throw new Error(
      `Node kind "${kind}" requires a real handler. ` +
        `Inject one via the NodeTypeRegistry before running the graph.`,
    );
  };
}

// ---------------------------------------------------------------------------
// Expression evaluator for branch / loop conditions
// ---------------------------------------------------------------------------

const OP_RE = /^(.+?)\s*(==|!=|<=|>=|<|>|contains|exists)\s*(.+)$/;

type CompareOp = '==' | '!=' | '<' | '>' | '<=' | '>=' | 'contains' | 'exists';

function evaluateExpression(expression: string, ctx: NodeHandlerContext): boolean {
  const trimmed = expression.trim();

  // "exists" is a unary op: "$nodeId.field exists"
  const existsMatch = trimmed.match(/^(.+?)\s+exists$/);
  if (existsMatch) {
    const ref = existsMatch[1].trim();
    const resolved = tryResolveRef(ref, ctx);
    return resolved !== undefined;
  }

  const match = trimmed.match(OP_RE);
  if (!match) {
    throw new Error(
      `Branch expression "${expression}" is invalid. ` +
        `Expected format: "lhs OP rhs" where OP ∈ {==, !=, <, >, <=, >=, contains, exists}.`,
    );
  }

  const lhsRaw = match[1].trim();
  const op = match[2] as CompareOp;
  const rhsRaw = match[3].trim();

  const lhs = tryResolveRef(lhsRaw, ctx);
  const rhs = tryResolveRef(rhsRaw, ctx);

  switch (op) {
    case '==':
      return lhs === rhs;
    case '!=':
      return lhs !== rhs;
    case '<':
      return Number(lhs) < Number(rhs);
    case '>':
      return Number(lhs) > Number(rhs);
    case '<=':
      return Number(lhs) <= Number(rhs);
    case '>=':
      return Number(lhs) >= Number(rhs);
    case 'contains':
      return String(lhs).includes(String(rhs));
    default:
      return false;
  }
}

function tryResolveRef(ref: string, ctx: NodeHandlerContext): unknown {
  // Strip quotes from literals.
  const unquoted = ref.replace(/^["']|["']$/g, '');
  if (unquoted.startsWith('$')) {
    const dotIdx = unquoted.indexOf('.');
    if (dotIdx > 1) {
      const nodeId = unquoted.slice(1, dotIdx);
      const fieldPath = unquoted.slice(dotIdx + 1);
      const nodeOutput = ctx.outputs.get(nodeId);
      if (!nodeOutput) return undefined;
      if (fieldPath === '_') return nodeOutput.value;
      return getNestedValue(nodeOutput.value, fieldPath);
    }
  }
  // Try as number.
  const num = Number(unquoted);
  if (!Number.isNaN(num) && unquoted !== '') return num;
  return unquoted;
}

function getNestedValue(obj: unknown, path: string): unknown {
  const pskills = path.split('.');
  let current: unknown = obj;
  for (const part of pskills) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

// ---------------------------------------------------------------------------
// Default config fields per kind — drives the property panel
// ---------------------------------------------------------------------------

// Webhook triggers are hidden until the authenticated receiver lands (R-AUT-06).
// Existing graphs keep the `webhook` config and handler for compatibility.
const TRIGGER_FIELDS: ConfigFieldDescriptor[] = [
  {
    key: 'triggerKind',
    label: 'Trigger kind',
    type: 'select',
    options: [
      { value: 'manual', label: 'Manual' },
      { value: 'scheduled', label: 'Scheduled' },
    ],
    defaultValue: 'manual',
  },
  { key: 'schedule', label: 'Schedule', type: 'cron', placeholder: '0 9 * * 1-5' },
  {
    key: 'enabled',
    label: 'Enabled',
    type: 'select',
    options: [
      { value: 'true', label: 'Yes' },
      { value: 'false', label: 'No' },
    ],
    defaultValue: 'true',
  },
];

const INPUT_FIELDS: ConfigFieldDescriptor[] = [
  { key: 'name', label: 'Variable name', type: 'text', required: true, placeholder: 'myInput' },
  {
    key: 'type',
    label: 'Type',
    type: 'select',
    options: [
      { value: 'text', label: 'Text' },
      { value: 'number', label: 'Number' },
      { value: 'json', label: 'JSON' },
    ],
    defaultValue: 'text',
  },
  { key: 'defaultValue', label: 'Default value', type: 'text' },
];

const LLM_FIELDS: ConfigFieldDescriptor[] = [
  {
    key: 'providerId',
    label: 'Provider',
    type: 'text',
    required: true,
    placeholder: 'provider id from the current catalogue',
  },
  {
    key: 'modelId',
    label: 'Model',
    type: 'text',
    required: true,
    placeholder: 'model id from the current catalogue',
  },
  { key: 'systemPrompt', label: 'System prompt', type: 'textarea' },
  { key: 'prompt', label: 'User prompt', type: 'textarea', required: true },
  { key: 'temperature', label: 'Temperature', type: 'number', defaultValue: 0.7 },
  { key: 'maxTokens', label: 'Max tokens', type: 'number', defaultValue: 1024 },
];

const TOOL_FIELDS: ConfigFieldDescriptor[] = [
  { key: 'toolName', label: 'Tool name', type: 'text', required: true, placeholder: 'bash' },
  { key: 'inputTemplate', label: 'Input template', type: 'textarea', required: true },
];

const BRANCH_FIELDS: ConfigFieldDescriptor[] = [
  {
    key: 'expression',
    label: 'Condition',
    type: 'text',
    required: true,
    placeholder: '$input.status == "active"',
  },
];

const LOOP_FIELDS: ConfigFieldDescriptor[] = [
  { key: 'condition', label: 'Continue while', type: 'text', required: true },
  { key: 'maxIterations', label: 'Max iterations', type: 'number', defaultValue: 10 },
];

const MERGE_FIELDS: ConfigFieldDescriptor[] = [
  {
    key: 'strategy',
    label: 'Merge strategy',
    type: 'select',
    options: [
      { value: 'first', label: 'First' },
      { value: 'all', label: 'All' },
      { value: 'concat', label: 'Concatenate' },
    ],
    defaultValue: 'all',
  },
];

const CODE_FIELDS: ConfigFieldDescriptor[] = [
  {
    key: 'language',
    label: 'Language',
    type: 'select',
    options: [
      { value: 'js', label: 'JavaScript' },
      { value: 'python', label: 'Python' },
    ],
    defaultValue: 'js',
  },
  { key: 'source', label: 'Source code', type: 'code', required: true },
  {
    key: 'timeoutMs',
    label: 'Timeout',
    type: 'number',
    placeholder: '5000',
  },
  {
    key: 'memoryLimitBytes',
    label: 'Memory limit',
    type: 'number',
    placeholder: '16777216',
  },
];

const SUBAGENT_FIELDS: ConfigFieldDescriptor[] = [
  { key: 'subagentName', label: 'Daemon', type: 'text', required: true, placeholder: 'explorer' },
  { key: 'taskTemplate', label: 'Task template', type: 'textarea', required: true },
];

const OUTPUT_FIELDS: ConfigFieldDescriptor[] = [
  {
    key: 'format',
    label: 'Format',
    type: 'select',
    options: [
      { value: 'text', label: 'Plain text' },
      { value: 'json', label: 'JSON' },
      { value: 'markdown', label: 'Markdown' },
    ],
    defaultValue: 'text',
  },
  { key: 'displayLabel', label: 'Display label', type: 'text' },
];

const HTTP_FIELDS: ConfigFieldDescriptor[] = [
  {
    key: 'method',
    label: 'Method',
    type: 'select',
    options: [
      { value: 'GET', label: 'GET' },
      { value: 'POST', label: 'POST' },
      { value: 'PUT', label: 'PUT' },
      { value: 'PATCH', label: 'PATCH' },
      { value: 'DELETE', label: 'DELETE' },
    ],
    defaultValue: 'GET',
    required: true,
  },
  {
    key: 'url',
    label: 'URL',
    type: 'text',
    required: true,
    placeholder: 'https://api.example.com/data',
  },
  {
    key: 'headers',
    label: 'Headers',
    type: 'textarea',
    placeholder: '{"Authorization": "$vault.API_KEY"}',
  },
  { key: 'body', label: 'Body', type: 'textarea', placeholder: '{"key": "value"}' },
  { key: 'timeoutSecs', label: 'Timeout (s)', type: 'number', defaultValue: 30 },
];

const RSS_FIELDS: ConfigFieldDescriptor[] = [
  {
    key: 'url',
    label: 'Feed URL',
    type: 'text',
    required: true,
    placeholder: 'https://example.com/feed.xml',
  },
  { key: 'maxItems', label: 'Max items', type: 'number', defaultValue: 10 },
];

const EMAIL_FIELDS: ConfigFieldDescriptor[] = [
  { key: 'to', label: 'To', type: 'text', required: true, placeholder: 'user@example.com' },
  { key: 'subject', label: 'Subject', type: 'text', required: true },
  { key: 'body', label: 'Body', type: 'textarea', required: true },
  {
    key: 'contentType',
    label: 'Content type',
    type: 'select',
    options: [
      { value: 'text', label: 'Plain text' },
      { value: 'html', label: 'HTML' },
    ],
    defaultValue: 'text',
  },
];

const FS_WATCH_FIELDS: ConfigFieldDescriptor[] = [
  { key: 'path', label: 'Watch path', type: 'text', required: true, placeholder: './src' },
  { key: 'pattern', label: 'File pattern', type: 'text', placeholder: '*.ts' },
  {
    key: 'events',
    label: 'Events',
    type: 'select',
    options: [
      { value: 'create,modify,delete', label: 'All' },
      { value: 'create,modify', label: 'Create & Modify' },
      { value: 'create', label: 'Create only' },
      { value: 'modify', label: 'Modify only' },
      { value: 'delete', label: 'Delete only' },
    ],
    defaultValue: 'create,modify,delete',
  },
];

const GIT_EVENT_FIELDS: ConfigFieldDescriptor[] = [
  {
    key: 'eventTypes',
    label: 'Event types',
    type: 'select',
    options: [
      { value: 'push,pull_request,issue', label: 'All' },
      { value: 'push', label: 'Push' },
      { value: 'pull_request', label: 'Pull Request' },
      { value: 'issue', label: 'Issue' },
      { value: 'push,pull_request', label: 'Push & PR' },
    ],
    defaultValue: 'push,pull_request,issue',
  },
  { key: 'repoPath', label: 'Repo path', type: 'text', placeholder: 'Current project' },
];

const APPROVAL_FIELDS: ConfigFieldDescriptor[] = [
  {
    key: 'prompt',
    label: 'Prompt',
    type: 'textarea',
    required: true,
    placeholder: 'Approve this action?',
  },
  {
    key: 'defaultAction',
    label: 'Default action',
    type: 'select',
    options: [
      { value: 'approve', label: 'Approve' },
      { value: 'reject', label: 'Reject' },
    ],
    defaultValue: 'reject',
  },
  { key: 'timeoutSecs', label: 'Timeout (s)', type: 'number', placeholder: '300' },
];

// ---------------------------------------------------------------------------
// Default handle descriptors per kind
// ---------------------------------------------------------------------------

function defaultHandles(kind: NodeKind): NodeHandleDescriptor[] {
  switch (kind) {
    case 'trigger':
    case 'input':
    case 'fs-watch':
    case 'git-event':
      return [{ id: 'default', type: 'output', label: '' }];
    case 'llm':
    case 'tool':
    case 'code':
    case 'subagent':
    case 'http':
    case 'rss':
    case 'email':
      return [
        { id: 'default', type: 'input', label: '' },
        { id: 'default', type: 'output', label: '' },
      ];
    case 'branch':
      return [
        { id: 'default', type: 'input', label: '' },
        { id: 'true', type: 'output', label: 'True' },
        { id: 'false', type: 'output', label: 'False' },
      ];
    case 'loop':
      return [
        { id: 'default', type: 'input', label: '' },
        { id: 'body', type: 'output', label: 'Body' },
        { id: 'exit', type: 'output', label: 'Exit' },
      ];
    case 'merge':
      return [
        { id: 'default', type: 'input', label: '' },
        { id: 'default', type: 'output', label: '' },
      ];
    case 'output':
    case 'approval':
      return [
        { id: 'default', type: 'input', label: '' },
        { id: 'approved', type: 'output', label: 'Approved' },
        { id: 'rejected', type: 'output', label: 'Rejected' },
      ];
    case 'moirai_advance':
    case 'memory_write':
      return [
        { id: 'default', type: 'input', label: '' },
        { id: 'default', type: 'output', label: '' },
      ];
  }
}

// ---------------------------------------------------------------------------
// createDefaultNodeTypes
// ---------------------------------------------------------------------------

/**
 * Create a NodeTypeRegistry populated with all 16 node kinds.
 *
 * Trigger, input, branch, merge, output, http, rss, email, fs-watch,
 * git-event, and approval have real handlers.
 * LLM, tool, loop, code, and subagent have stub handlers that throw
 * "not-implemented" — inject real handlers via the desktop app.
 */
export function createDefaultNodeTypes(): NodeTypeRegistry {
  const registry = new NodeTypeRegistry();

  const defs: Array<NodeTypeDefinition> = [
    {
      kind: 'trigger',
      label: 'Trigger',
      icon: 'Zap',
      defaultLabel: 'Trigger',
      configFields: TRIGGER_FIELDS,
      handles: defaultHandles('trigger'),
      handler: triggerHandler,
    },
    {
      kind: 'input',
      label: 'Input',
      icon: 'TextCursorInput',
      defaultLabel: 'Input',
      configFields: INPUT_FIELDS,
      handles: defaultHandles('input'),
      handler: inputHandler,
    },
    {
      kind: 'llm',
      label: 'LLM Call',
      icon: 'Brain',
      defaultLabel: 'LLM Call',
      configFields: LLM_FIELDS,
      handles: defaultHandles('llm'),
      handler: stubHandler('llm'),
    },
    {
      kind: 'tool',
      label: 'Tool',
      icon: 'Wrench',
      defaultLabel: 'Tool',
      configFields: TOOL_FIELDS,
      handles: defaultHandles('tool'),
      handler: stubHandler('tool'),
    },
    {
      kind: 'branch',
      label: 'Branch',
      icon: 'GitBranch',
      defaultLabel: 'Branch',
      configFields: BRANCH_FIELDS,
      handles: defaultHandles('branch'),
      handler: branchHandler,
    },
    {
      kind: 'loop',
      label: 'Loop',
      icon: 'Repeat',
      defaultLabel: 'Loop',
      configFields: LOOP_FIELDS,
      handles: defaultHandles('loop'),
      handler: stubHandler('loop'),
    },
    {
      kind: 'merge',
      label: 'Merge',
      icon: 'Merge',
      defaultLabel: 'Merge',
      configFields: MERGE_FIELDS,
      handles: defaultHandles('merge'),
      handler: mergeHandler,
    },
    {
      kind: 'code',
      label: 'Code',
      icon: 'Code',
      defaultLabel: 'Code',
      configFields: CODE_FIELDS,
      handles: defaultHandles('code'),
      handler: stubHandler('code'),
    },
    {
      kind: 'subagent',
      label: 'Daemon',
      icon: 'Skull',
      defaultLabel: 'Daemon',
      configFields: SUBAGENT_FIELDS,
      handles: defaultHandles('subagent'),
      handler: stubHandler('subagent'),
    },
    {
      kind: 'output',
      label: 'Output',
      icon: 'Monitor',
      defaultLabel: 'Output',
      configFields: OUTPUT_FIELDS,
      handles: defaultHandles('output'),
      handler: outputHandler,
    },
    {
      kind: 'http',
      label: 'HTTP Request',
      icon: 'Globe',
      defaultLabel: 'HTTP Request',
      configFields: HTTP_FIELDS,
      handles: defaultHandles('http'),
      handler: httpHandler,
    },
    {
      kind: 'rss',
      label: 'RSS Feed',
      icon: 'Rss',
      defaultLabel: 'RSS Feed',
      configFields: RSS_FIELDS,
      handles: defaultHandles('rss'),
      handler: rssHandler,
    },
    {
      kind: 'email',
      label: 'Email',
      icon: 'Mail',
      defaultLabel: 'Email',
      configFields: EMAIL_FIELDS,
      handles: defaultHandles('email'),
      handler: emailHandler,
    },
    {
      kind: 'fs-watch',
      label: 'File Watcher',
      icon: 'Eye',
      defaultLabel: 'File Watcher',
      configFields: FS_WATCH_FIELDS,
      handles: defaultHandles('fs-watch'),
      handler: fsWatchHandler,
    },
    {
      kind: 'git-event',
      label: 'Git Event',
      icon: 'GitFork',
      defaultLabel: 'Git Event',
      configFields: GIT_EVENT_FIELDS,
      handles: defaultHandles('git-event'),
      handler: gitEventHandler,
    },
    {
      kind: 'approval',
      label: 'Approval',
      icon: 'ShieldCheck',
      defaultLabel: 'Approval',
      configFields: APPROVAL_FIELDS,
      handles: defaultHandles('approval'),
      handler: approvalHandler,
    },
    // Phase 6 (H19): new node kinds for cross-engine workflow integration.
    // Stub handlers — the desktop app injects real implementations.
    {
      kind: 'moirai_advance',
      label: 'Advance Goal',
      icon: 'Target',
      defaultLabel: 'Advance Goal',
      configFields: [],
      handles: defaultHandles('moirai_advance'),
      handler: stubHandler('moirai_advance'),
    },
    {
      kind: 'memory_write',
      label: 'Write Memory',
      icon: 'Brain',
      defaultLabel: 'Write Memory',
      configFields: [],
      handles: defaultHandles('memory_write'),
      handler: stubHandler('memory_write'),
    },
  ];

  for (const def of defs) {
    registry.register(def);
  }

  return registry;
}
