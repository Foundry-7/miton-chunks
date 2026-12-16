import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  agent as createAcpAgentApp,
  PROTOCOL_VERSION,
  RequestError,
  type AgentConnection,
  type AgentContext,
  type CancelNotification,
  type InitializeResponse,
  type LoadSessionRequest,
  type LoadSessionResponse,
  type NewSessionResponse,
  type PromptRequest,
  type PromptResponse,
  type StopReason,
  type Stream,
} from '@agentclientprotocol/sdk';
import {
  buildSessionMeta,
  createAgent,
  persistSession,
  type Agent as MitonAgent,
  type AgentMode,
} from '@miton/sdk';
import { createNodeProjectHost, type NodeProjectHost } from '@miton/sdk/node';
import type { AgentEvent } from '@miton/tempest';
import type { LLMProvider } from '@miton/shared';
import { CLI_POLICY_RULES } from './policyBundle';
import { createCliBeforeStream } from './cliForge';
import { cliProjectPromptContext } from './cliPromptContext';
import { buildCliSystemPrompt } from '../tui/cliSystemPrompt';
import { loadProjectInstructions } from './projectInstructions';
import { policyRulesDir, workflowStateDir } from './providerConfig';
import { resolveHeadlessProvider } from './resolveProvider';
import { CLI_VERSION } from './version';

export type AcpApproveRequest = {
  readonly toolName: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly callId?: string;
  readonly signal?: AbortSignal;
};

export interface AcpServerOptions {
  readonly projectRoot: string;
  readonly providerId?: string;
  readonly modelId?: string;
  readonly version?: string;
  readonly trustWorkspace?: boolean;
  readonly stateDir?: string;
  readonly approvalTimeoutMs?: number;
  readonly sessionFactory?: (ctx: {
    projectRoot: string;
    sessionId: string;
    trustWorkspace: boolean;
    stateDir: string;
    approve: (req: AcpApproveRequest) => Promise<boolean>;
  }) => Promise<AcpSessionHandle>;
}

export interface AcpSessionHandle {
  readonly agent: Pick<MitonAgent, 'prompt' | 'resume' | 'abort' | 'abortSignal' | 'sessions'>;
  readonly host?: Pick<NodeProjectHost, 'dispose'>;
  readonly persistOnTurn?: boolean;
}

interface ActiveSessionState {
  readonly sessionId: string;
  readonly handle: AcpSessionHandle;
  readonly isPersisted: boolean;
  activeTurn: boolean;
  cancelled: boolean;
  readonly pendingApprovals: Map<string, (approved: boolean) => void>;
}

function canonicalExistingDir(dirPath: string): string {
  return realpathSync.native(resolve(dirPath));
}

function promptTextFromRequest(params: PromptRequest): string {
  const parts: string[] = [];
  for (const block of params.prompt) {
    if (block.type === 'text') {
      parts.push(block.text);
    } else if (block.type === 'resource_link') {
      parts.push(`[resource: ${block.uri}]`);
    } else if (block.type === 'resource' && 'text' in block.resource) {
      parts.push(block.resource.text);
    }
  }
  return parts.join('\n').trim();
}

function mapStopReason(reason: string | undefined, cancelled: boolean): StopReason {
  if (cancelled || reason === 'aborted') return 'cancelled';
  if (reason === 'max_turns') return 'max_turn_requests';
  return 'end_turn';
}

function messageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) =>
      typeof block === 'object' && block !== null && 'text' in block
        ? String((block as { text: unknown }).text ?? '')
        : '',
    )
    .join('');
}

async function createDefaultAcpSession(ctx: {
  canonicalRoot: string;
  sessionId: string;
  trustWorkspace: boolean;
  stateDir: string;
  options: AcpServerOptions;
  approve: (req: AcpApproveRequest) => Promise<boolean>;
  seedEmpty: boolean;
}): Promise<AcpSessionHandle> {
  const resolved = await resolveHeadlessProvider({
    readUnpinnedKeychain: false,
    providerId: ctx.options.providerId,
  });
  if (resolved === null) {
    throw RequestError.authRequired(
      undefined,
      'No active provider configured. Run `miton setup` or `miton connect <provider>`.',
    );
  }
  const provider: LLMProvider = resolved.provider;
  const modelId = ctx.options.modelId ?? resolved.model;
  const mode: AgentMode = ctx.trustWorkspace ? 'confirm' : 'plan';
  const trust = ctx.trustWorkspace ? 'trusted' : 'untrusted';
  const instructions = await loadProjectInstructions(ctx.canonicalRoot);
  let activeAgent: MitonAgent | null = null;
  const host = createNodeProjectHost({
    projectRoot: ctx.canonicalRoot,
    mode,
    trust,
    policyRulesDir: policyRulesDir(),
    policyRules: CLI_POLICY_RULES,
    approve: ctx.trustWorkspace ? ctx.approve : undefined,
    getAbortSignal: () => activeAgent?.abortSignal(),
  });
  const system = buildCliSystemPrompt({
    mode,
    projectRoot: ctx.canonicalRoot,
    trustWorkspace: ctx.trustWorkspace,
    capabilities: host.capabilities,
    toolNames: host.tools.map((tool) => tool.name),
    planContract: 'headless',
  });
  const agent = createAgent({
    provider,
    model: modelId,
    mode,
    system,
    beforeStream: createCliBeforeStream({
      sessionId: ctx.sessionId,
      projectRoot: ctx.canonicalRoot,
      mode,
      promptContext: cliProjectPromptContext(ctx.trustWorkspace, instructions),
    }),
    tools: [...host.tools],
    toolDispatcher: host.toolDispatcher,
    stateDir: ctx.stateDir,
    projectRoot: ctx.canonicalRoot,
  });
  activeAgent = agent;
  if (ctx.seedEmpty) {
    await persistSession(
      ctx.stateDir,
      buildSessionMeta(ctx.sessionId, modelId, mode, 0, undefined, undefined, ctx.canonicalRoot),
      [],
    );
  }
  return { agent, host, persistOnTurn: true };
}

export function startAcpServer(stream: Stream, options: AcpServerOptions): AgentConnection {
  const canonicalRoot = canonicalExistingDir(options.projectRoot);
  const stateDir = options.stateDir ?? workflowStateDir();
  const trustWorkspace = options.trustWorkspace === true;
  const sessions = new Map<string, ActiveSessionState>();
  const loading = new Set<string>();
  let closed = false;

  const makeApprove = (
    sessionId: string,
    getClient: () => AgentContext | null,
  ): ((req: AcpApproveRequest) => Promise<boolean>) => {
    return async (req: AcpApproveRequest): Promise<boolean> => {
      const session = sessions.get(sessionId);
      const client = getClient();
      if (!session || !client || session.cancelled || req.signal?.aborted) {
        return false;
      }
      const toolCallId = req.callId ?? randomUUID();
      if (session.pendingApprovals.has(toolCallId)) return false;
      return new Promise<boolean>((resolveApproval) => {
        let settled = false;
        const finish = (approved: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(expiry);
          session.pendingApprovals.delete(toolCallId);
          req.signal?.removeEventListener('abort', onAbort);
          resolveApproval(approved);
        };
        const onAbort = () => finish(false);
        const expiry = setTimeout(onAbort, options.approvalTimeoutMs ?? 60_000);
        expiry.unref?.();
        req.signal?.addEventListener('abort', onAbort, { once: true });
        session.pendingApprovals.set(toolCallId, finish);

        void client
          .request('session/request_permission', {
            sessionId,
            toolCall: {
              toolCallId,
              title: req.toolName,
              status: 'pending',
              rawInput: req.input,
            },
            options: [
              { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
              { optionId: 'reject_once', name: 'Reject once', kind: 'reject_once' },
            ],
          })
          .then((response) => {
            if (sessions.get(sessionId) !== session || session.cancelled || req.signal?.aborted) {
              finish(false);
              return;
            }
            const outcome = response?.outcome;
            const approved = outcome?.outcome === 'selected' && outcome.optionId === 'allow_once';
            finish(approved);
          })
          .catch(() => {
            finish(false);
          });
      });
    };
  };

  let activeClient: AgentContext | null = null;

  const app = createAcpAgentApp()
    .onRequest('initialize', async (): Promise<InitializeResponse> => ({
      protocolVersion: PROTOCOL_VERSION,
      agentInfo: {
        name: 'miton',
        title: 'Miton',
        version: options.version ?? CLI_VERSION,
      },
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: {
          embeddedContext: true,
          image: false,
          audio: false,
        },
      },
    }))
    .onRequest('authenticate', async () => ({}))
    .onRequest('session/new', async ({ params, client }): Promise<NewSessionResponse> => {
      activeClient = client;
      let requestedCwd: string;
      try {
        requestedCwd = canonicalExistingDir(params.cwd);
      } catch {
        throw RequestError.invalidParams(
          undefined,
          `Workspace directory does not exist: ${params.cwd}`,
        );
      }
      if (requestedCwd !== canonicalRoot) {
        throw RequestError.invalidParams(
          undefined,
          `Workspace cwd (${requestedCwd}) does not match bound --project root (${canonicalRoot}).`,
        );
      }

      const sessionId = randomUUID();
      const approve = makeApprove(sessionId, () => activeClient);
      const handle = options.sessionFactory
        ? await options.sessionFactory({
            projectRoot: canonicalRoot,
            sessionId,
            trustWorkspace,
            stateDir,
            approve,
          })
        : await createDefaultAcpSession({
            canonicalRoot,
            sessionId,
            trustWorkspace,
            stateDir,
            options,
            approve,
            seedEmpty: true,
          });

      if (closed) {
        await handle.host?.dispose();
        throw RequestError.invalidParams(undefined, 'The editor connection closed.');
      }
      sessions.set(sessionId, {
        sessionId,
        handle,
        isPersisted: handle.persistOnTurn === true,
        activeTurn: false,
        cancelled: false,
        pendingApprovals: new Map(),
      });
      return { sessionId };
    })
    .onRequest(
      'session/load',
      async ({
        params,
        client,
      }: {
        params: LoadSessionRequest;
        client: AgentContext;
      }): Promise<LoadSessionResponse> => {
        activeClient = client;
        let requestedCwd: string;
        try {
          requestedCwd = canonicalExistingDir(params.cwd);
        } catch {
          throw RequestError.invalidParams(
            undefined,
            `Workspace directory does not exist: ${params.cwd}`,
          );
        }
        if (requestedCwd !== canonicalRoot) {
          throw RequestError.invalidParams(
            undefined,
            `Workspace cwd (${requestedCwd}) does not match bound --project root (${canonicalRoot}).`,
          );
        }

        const previous = sessions.get(params.sessionId);
        if (
          previous?.activeTurn ||
          (previous !== undefined && previous.pendingApprovals.size > 0) ||
          loading.has(params.sessionId)
        ) {
          throw RequestError.invalidParams(
            undefined,
            'This session is busy. Try again when it is idle.',
          );
        }
        loading.add(params.sessionId);
        let candidate: AcpSessionHandle | undefined;
        try {
          const approve = makeApprove(params.sessionId, () => activeClient);
          const handle = options.sessionFactory
            ? await options.sessionFactory({
                projectRoot: canonicalRoot,
                sessionId: params.sessionId,
                trustWorkspace,
                stateDir,
                approve,
              })
            : await createDefaultAcpSession({
                canonicalRoot,
                sessionId: params.sessionId,
                trustWorkspace,
                stateDir,
                options,
                approve,
                seedEmpty: false,
              });
          candidate = handle;

          const [messages, meta] = await Promise.all([
            handle.agent.sessions.show(params.sessionId),
            handle.agent.sessions.meta(params.sessionId),
          ]);
          if (!messages || !meta) {
            throw RequestError.invalidParams(undefined, `Session ${params.sessionId} not found.`);
          }
          let storedRoot: string | null = null;
          if (meta.projectRoot) {
            try {
              storedRoot = canonicalExistingDir(meta.projectRoot);
            } catch {
              storedRoot = null;
            }
          }
          if (storedRoot !== canonicalRoot) {
            throw RequestError.invalidParams(
              undefined,
              `Session ${params.sessionId} belongs to a different project and cannot be loaded here.`,
            );
          }

          for (const msg of messages) {
            const text = messageText(msg.content);
            if (!text) continue;
            if (msg.role === 'user') {
              await client.notify('session/update', {
                sessionId: params.sessionId,
                update: {
                  sessionUpdate: 'user_message_chunk',
                  content: { type: 'text', text },
                },
              });
            } else if (msg.role === 'assistant') {
              await client.notify('session/update', {
                sessionId: params.sessionId,
                update: {
                  sessionUpdate: 'agent_message_chunk',
                  content: { type: 'text', text },
                },
              });
            }
          }

          if (closed) throw RequestError.invalidParams(undefined, 'The editor connection closed.');
          const current = sessions.get(params.sessionId);
          if (current?.activeTurn || (current !== undefined && current.pendingApprovals.size > 0)) {
            throw RequestError.invalidParams(
              undefined,
              'This session is busy. Try again when it is idle.',
            );
          }
          if (previous) {
            previous.cancelled = true;
            for (const finish of previous.pendingApprovals.values()) {
              finish(false);
            }
            previous.pendingApprovals.clear();
          }
          sessions.set(params.sessionId, {
            sessionId: params.sessionId,
            handle,
            isPersisted: true,
            activeTurn: false,
            cancelled: false,
            pendingApprovals: new Map(),
          });
          candidate = undefined;
          await previous?.handle.host?.dispose();
          return {};
        } finally {
          loading.delete(params.sessionId);
          await candidate?.host?.dispose();
        }
      },
    )
    .onRequest('session/prompt', async ({ params, client }): Promise<PromptResponse> => {
      activeClient = client;
      const session = sessions.get(params.sessionId);
      if (!session) {
        throw RequestError.invalidParams(undefined, `Unknown ACP session: ${params.sessionId}`);
      }
      if (session.activeTurn || loading.has(params.sessionId)) {
        throw RequestError.invalidParams(
          undefined,
          `Session ${params.sessionId} already has an active turn in flight.`,
        );
      }

      const text = promptTextFromRequest(params);
      if (!text) {
        throw RequestError.invalidParams(undefined, 'Prompt content must not be empty.');
      }

      session.activeTurn = true;
      session.cancelled = false;
      let stopReason: StopReason = 'end_turn';

      try {
        const streamEvents: AsyncIterable<AgentEvent> = session.isPersisted
          ? session.handle.agent.resume(session.sessionId, text)
          : session.handle.agent.prompt(text);

        for await (const event of streamEvents) {
          if (event.type === 'text' && event.delta.length > 0) {
            await client.notify('session/update', {
              sessionId: session.sessionId,
              update: {
                sessionUpdate: 'agent_message_chunk',
                content: { type: 'text', text: event.delta },
              },
            });
          } else if (event.type === 'thinking' && event.delta.length > 0) {
            await client.notify('session/update', {
              sessionId: session.sessionId,
              update: {
                sessionUpdate: 'agent_thought_chunk',
                content: { type: 'text', text: event.delta },
              },
            });
          } else if (event.type === 'tool_call') {
            await client.notify('session/update', {
              sessionId: session.sessionId,
              update: {
                sessionUpdate: 'tool_call',
                toolCallId: event.call.id,
                title: event.call.name,
                status: 'in_progress',
                rawInput: event.call.input,
              },
            });
          } else if (event.type === 'tool_result') {
            await client.notify('session/update', {
              sessionId: session.sessionId,
              update: {
                sessionUpdate: 'tool_call_update',
                toolCallId: event.result.callId,
                status: event.result.isError ? 'failed' : 'completed',
                content: [
                  {
                    type: 'content',
                    content: { type: 'text', text: event.result.content },
                  },
                ],
              },
            });
          } else if (event.type === 'done') {
            stopReason = mapStopReason(event.stopReason, session.cancelled);
          }
        }
        if (session.cancelled) {
          stopReason = 'cancelled';
        }
        return { stopReason };
      } finally {
        session.activeTurn = false;
      }
    })
    .onNotification('session/cancel', async ({ params }: { params: CancelNotification }) => {
      const session = sessions.get(params.sessionId);
      if (!session) return;
      session.cancelled = true;
      for (const resolvePending of [...session.pendingApprovals.values()]) {
        resolvePending(false);
      }
      session.pendingApprovals.clear();
      await session.handle.agent.abort();
    });

  const connection = app.connect(stream);

  void connection.closed.then(async () => {
    closed = true;
    activeClient = null;
    for (const session of sessions.values()) {
      session.cancelled = true;
      for (const resolvePending of [...session.pendingApprovals.values()]) {
        resolvePending(false);
      }
      session.pendingApprovals.clear();
      await session.handle.agent.abort().catch(() => undefined);
      await session.handle.host?.dispose().catch(() => undefined);
    }
    sessions.clear();
  });

  return connection;
}
