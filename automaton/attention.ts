/**
 * Attention publisher contract (ADR-0038 §2 / Phase 7.10 publishers).
 *
 * Every agent run in Miton — the foreground Tempest stream, background
 * daemons, verifier subagents, goal-loop iterations, workflow runs, and the
 * one-shot prompt generator — announces its state through this module. The
 * desktop binds a sink that forwards records into `attentionStore`; the
 * Sidebar badge, Suggestion Strip chip, `RecoveryBanner`, and the OS
 * notification dispatcher all read from there.
 *
 * Two rules keep the packages framework-agnostic:
 *
 * 1. **The sink is injected, never imported.** `@miton/shared` owns the types
 *    and a single mutable sink slot; only the host (the desktop app) calls
 *    `setAttentionSink`. A package that publishes with no sink bound — the
 *    `@miton/sdk` runner, the CLI, a unit test — is a no-op.
 * 2. **The context is passed per run.** A package cannot know which project or
 *    chronicle owns its run, so the caller supplies an `AttentionContext`.
 *    Without one there is nothing to badge, so publishing is skipped rather
 *    than emitting a record with an empty `projectId`.
 *
 * Publishing must never break the run it is describing: every sink call is
 * wrapped, and a throwing sink is dropped rather than propagated.
 */

// ---------------------------------------------------------------------------
// Canonical vocabulary (ADR-0038 §2 — shared with `attentionStore`)
// ---------------------------------------------------------------------------

export type AgentRunKind =
  | 'foreground_chat'
  | 'daemon'
  | 'verifier_subagent'
  | 'goal_loop'
  | 'workflow_run'
  | 'prompt_generation';

export type AttentionState =
  'running' | 'awaiting_user_input' | 'awaiting_permission' | 'stalled' | 'crashed' | 'completed';

/**
 * States that put a project in the "needs attention" set (ADR-0038 §3 / §11).
 * Deliberately excludes `running` — a healthy background agent does not badge
 * the Sidebar or fire OS notifications (glossary: running → no badge).
 */
export const NEEDS_ATTENTION_STATES: ReadonlySet<AttentionState> = new Set<AttentionState>([
  'awaiting_user_input',
  'awaiting_permission',
  'stalled',
  'crashed',
]);

/**
 * Non-terminal states a surface may lead with via `getActive`. Includes
 * `running` so a project with only healthy agents still has a lead record.
 */
export const ACTIVE_ATTENTION_STATES: ReadonlySet<AttentionState> = new Set<AttentionState>([
  'running',
  'awaiting_user_input',
  'awaiting_permission',
  'stalled',
  'crashed',
]);

/**
 * @deprecated Prefer `NEEDS_ATTENTION_STATES` (badges / notify) or
 * `ACTIVE_ATTENTION_STATES` (`getActive`). Kept as an alias of the active set
 * so AUDIT-C3-era callers that meant "any live run" keep compiling.
 */
export const ATTENTIVE_STATES: ReadonlySet<AttentionState> = ACTIVE_ATTENTION_STATES;

/** Terminal states — no further publish is expected for the run. */
export const TERMINAL_ATTENTION_STATES: ReadonlySet<AttentionState> = new Set<AttentionState>([
  'crashed',
  'completed',
]);

/**
 * The last event observed on the run, carried for diagnostics (ADR-0038 §7).
 * Deliberately not `AgentEvent` from `@miton/tempest`: daemons, workflows, and
 * the goal loop all emit different event unions, and the attention surface only
 * needs a redactable envelope.
 */
export interface AttentionEventSnapshot {
  kind: string;
  payload: Record<string, unknown>;
  timestamp: number;
}

export interface AttentionRecord {
  agentRunId: string;
  parentAgentRunId?: string;
  projectId: string;
  chronicleId?: string;
  kind: AgentRunKind;
  state: AttentionState;
  summary: string;
  updatedAt: number;
  lastEvent: AttentionEventSnapshot;
  pinned: boolean;
}

/**
 * Where a run lives. Supplied by the host at spawn time — packages never
 * resolve project identity themselves.
 */
export interface AttentionContext {
  projectId: string;
  /** Chronicle (session) the run belongs to; absent for unbound daemons. */
  chronicleId?: string;
  /** Parent run for nested runs (goal loop → verifier, workflow → subagent). */
  parentAgentRunId?: string;
}

/**
 * The host-side receiver. `publish` upserts; `retract` removes a record
 * outright — used for user-initiated cancellation, which ADR-0038 §6 and
 * ADR-0023 keep distinct from `crashed` so Omen's crash rate stays honest.
 */
export interface AttentionSink {
  publish(record: AttentionRecord): void;
  retract(agentRunId: string): void;
}

// ---------------------------------------------------------------------------
// Redaction (ADR-0038 §7 — Aegis shapes; the store re-applies this on insert)
// ---------------------------------------------------------------------------

const SECRET_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{8,}/g,
  /\bghp_[A-Za-z0-9]{8,}/g,
  /\bxoxb-[A-Za-z0-9-]{8,}/g,
  /\bvault:\/\/\S+/g,
];

/** Longest summary the attention surface will carry before truncation. */
export const ATTENTION_TEXT_MAX = 512;

/**
 * Strip credential shapes and clamp length. Applied to every `summary` and to
 * every string in a `lastEvent` payload before a record leaves the publisher.
 */
export function redactAttentionText(value: string, max: number = ATTENTION_TEXT_MAX): string {
  let out = value;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, '[redacted]');
  }
  if (out.length > max) {
    return `${out.slice(0, max)}…[truncated]`;
  }
  return out;
}

/** Redact every string value in an event snapshot's payload. */
export function redactAttentionEvent(event: AttentionEventSnapshot): AttentionEventSnapshot {
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(event.payload)) {
    payload[key] = typeof value === 'string' ? redactAttentionText(value) : value;
  }
  return { kind: event.kind, payload, timestamp: event.timestamp };
}

// ---------------------------------------------------------------------------
// Sink registry
// ---------------------------------------------------------------------------

let activeSink: AttentionSink | null = null;

/** Bind the host sink. Pass `null` to unbind (test teardown, app shutdown). */
export function setAttentionSink(sink: AttentionSink | null): void {
  activeSink = sink;
}

/** The currently bound sink, or `null` when the process has no attention host. */
export function getAttentionSink(): AttentionSink | null {
  return activeSink;
}

/**
 * Publish one record. Fail-soft: a missing sink is a no-op and a throwing sink
 * is swallowed — an attention surface must never take down an agent run.
 */
export function publishAttention(record: AttentionRecord): void {
  const sink = activeSink;
  if (!sink) return;
  const safe: AttentionRecord = {
    ...record,
    summary: redactAttentionText(record.summary),
    lastEvent: redactAttentionEvent(record.lastEvent),
  };
  try {
    sink.publish(safe);
  } catch {
    // Deliberately swallowed — see module header.
  }
}

/** Remove a record (user-initiated cancellation only — never for errors). */
export function retractAttention(agentRunId: string): void {
  const sink = activeSink;
  if (!sink) return;
  try {
    sink.retract(agentRunId);
  } catch {
    // Deliberately swallowed — see module header.
  }
}

// ---------------------------------------------------------------------------
// Per-run publisher
// ---------------------------------------------------------------------------

export interface AttentionPublisherOptions {
  kind: AgentRunKind;
  agentRunId: string;
  /** Absent when the host did not supply project identity — publishing is skipped. */
  context?: AttentionContext;
  /**
   * Minimum gap between two publishes that repeat both the state *and* the
   * event kind. Guards the render storm ADR-0038 § Consequences calls out: a
   * text-delta stream would otherwise upsert on every token. A change of
   * state or of lifecycle event always publishes.
   */
  throttleMs?: number;
  clock?: () => number;
  pinned?: boolean;
}

export interface AttentionPublisher {
  readonly agentRunId: string;
  /** True when a sink and a context are both present. */
  readonly enabled: boolean;
  /** Publish a state for this run. Returns whether a record was emitted. */
  publish(state: AttentionState, summary: string, lastEvent?: AttentionEventSnapshot): boolean;
  /** Remove this run's record (cancellation). */
  retract(): void;
}

/** Default same-state throttle; matches the store's 250ms coalescing window. */
export const DEFAULT_ATTENTION_THROTTLE_MS = 250;

/**
 * Build a publisher bound to one agent run.
 *
 * The returned publisher is inert (but still callable) when no context was
 * supplied, so producers can publish unconditionally without branching on
 * whether their host wired attention.
 */
export function createAttentionPublisher(options: AttentionPublisherOptions): AttentionPublisher {
  const {
    kind,
    agentRunId,
    context,
    throttleMs = DEFAULT_ATTENTION_THROTTLE_MS,
    clock = () => Date.now(),
    pinned = false,
  } = options;

  let lastKey: string | null = null;
  let lastPublishedAt = 0;

  return {
    agentRunId,

    get enabled(): boolean {
      return context !== undefined && activeSink !== null;
    },

    publish(state, summary, lastEvent): boolean {
      if (context === undefined) return false;
      const now = clock();
      const event = lastEvent ?? { kind: state, payload: {}, timestamp: now };
      const key = `${state}|${event.kind}`;
      const repeat = lastKey === key;
      if (repeat && !TERMINAL_ATTENTION_STATES.has(state) && now - lastPublishedAt < throttleMs) {
        return false;
      }
      lastKey = key;
      lastPublishedAt = now;
      publishAttention({
        agentRunId,
        ...(context.parentAgentRunId !== undefined
          ? { parentAgentRunId: context.parentAgentRunId }
          : {}),
        projectId: context.projectId,
        ...(context.chronicleId !== undefined ? { chronicleId: context.chronicleId } : {}),
        kind,
        state,
        summary,
        updatedAt: now,
        lastEvent: event,
        pinned,
      });
      return true;
    },

    retract(): void {
      if (context === undefined) return;
      lastKey = null;
      retractAttention(agentRunId);
    },
  };
}
