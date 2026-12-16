/**
 * Condenser — message-level optimisation.
 *
 * Four passes:
 *
 *   1. `condense`             — summarise the oldest N non-system messages
 *                               into a single synthetic assistant note. Keeps
 *                               the most recent `keepRecent` messages intact
 *                               so the model still has the live conversation.
 *   2. `compress`             — strip old tool results down to a short status
 *                               note, drop stale tool definitions, and shrink
 *                               a long system prompt to its essential lines.
 *   3. `shrinkOpaquePayloads` — replaces long base64 / data-URL runs with a
 *                               digest-bearing placeholder. Pure regex
 *                               substitution; runs upstream of the strip +
 *                               condense passes so the summary benefits.
 *   4. `dedupeToolResults`    — replaces byte-identical `role: 'tool'`
 *                               messages with a back-reference placeholder;
 *                               preserves the tool-call ↔ tool-result
 *                               pairing invariant for OpenAI / Anthropic.
 *
 * Both `condense` and `compress` are pure: given the same input they produce
 * the same output, and the output is always a new array (no in-place mutation).
 */

import { UNKNOWN_CONTEXT_WINDOW_TOKENS } from './shared-types';
import type { Message, RoutingDecision, SharedSpendHeadroom, TaskCategory } from './shared-types';
import { estimateTokens, type TokenEstimate } from './tokens';
import {
  dedupeToolResults,
  shrinkOpaquePayloads,
  type DedupeToolResultsOptions,
  type ShrinkOpaquePayloadsOptions,
} from './payloadShrink';
import {
  type CategoryCondenserThreshold,
  resolveCategoryThreshold,
} from './data/condenser-thresholds';

export interface CondenseOptions {
  /**
   * Number of recent messages to keep verbatim. Defaults to 6.
   *
   * When `category` is provided AND `keepRecent` is undefined, the
   * effective `keepRecent` is derived from `getRecentTurnsBudget(category,
   * contextWindow)` — composed with the context-window baseline and the
   * per-category multiplier table from ADR-0134 / Phase 5.19.
   *
   * When `keepRecent` is explicit, it wins — `category` is only consulted
   * for the multiplier path.
   */
  readonly keepRecent?: number;
  /**
   * Max characters of the synthesised summary. Defaults to 600.
   */
  readonly maxSummaryChars?: number;
  /**
   * Phase 5.19 (ADR-0134) — the routing category whose per-category
   * threshold widens or narrows the `keepRecent` count. When provided,
   * `condense()` calls `getRecentTurnsBudget(category, contextWindow,
   * overrides)` to derive the effective recent-turns budget — unless
   * `keepRecent` is also explicitly set, in which case `keepRecent` wins.
   */
  readonly category?: TaskCategory;
  /**
   * Phase 5.19 (ADR-0134) — the model's context window in tokens.
   * Used by `getRecentTurnsBudget()` to pick the right band from the
   * context-window-keyed baseline. Ignored when `category` and
   * `keepRecent` are both undefined.
   */
  readonly contextWindow?: number;
  /**
   * Phase 5.19 (ADR-0134) — per-category overrides sourced from
   * `useSettingsStore.taskCondenserOverrides`. An undefined entry falls
   * through to `DEFAULT_THRESHOLDS`.
   */
  readonly categoryOverrides?: Readonly<Partial<Record<TaskCategory, CategoryCondenserThreshold>>>;
}

export interface CondenseResult {
  readonly messages: readonly Message[];
  readonly summarisedCount: number;
  readonly removedTokens: number;
  readonly summaryTokens: number;
}

const DEFAULT_KEEP_RECENT = 6;
const DEFAULT_SUMMARY_CHARS = 600;
const TOOL_RESULT_STRIP_THRESHOLD = 12;
export const SYSTEM_PROMPT_MAX_LINES = 60;
const STALE_TOOL_RESULT_PLACEHOLDER = '[old tool result removed by Forge]';

/**
 * Phase 5.19 (ADR-0134) — context-window-keyed baseline for the recent-turns
 * count. The architecture doc
 * (`docs/architecture/forge.md` §"The Condenser in Numbers") documents the
 * table; this implementation mirrors it.
 *
 * The threshold logic is band-based: the smallest band whose ceiling meets
 * the context window wins. A model with a 200k window sits at 16 recent
 * turns; a model with a 64k window sits at 12 (the 128k band's floor);
 * anything below 32k falls through to the 4-turn baseline.
 *
 * The band table is closed — `0` or negative context windows return the
 * 4-turn 8k floor so a degenerate `optimise()` call degrades gracefully.
 */
export function baselineRecentTurns(contextWindow: number): number {
  if (contextWindow >= 200000) return 16;
  if (contextWindow >= 128000) return 12;
  if (contextWindow >= 32000) return 8;
  return 4;
}

/**
 * Phase 5.19 (ADR-0134) — derive the effective recent-turns budget for a
 * given routing category and context window. The function reads the
 * per-category threshold (override or default), reads the context-window
 * baseline, applies the multiplier, then clips to the absolute floor /
 * ceiling. Pure; safe to call from `condense()` and the eval harness.
 *
 * The per-category override map takes precedence on conflict; an undefined
 * override falls through to `DEFAULT_THRESHOLDS`. The result is always a
 * positive integer (the 8k baseline is the floor of the floor — even a
 * 0.25× multiplier cannot drop below the absolute 4-turn floor).
 */
export function getRecentTurnsBudget(
  category: TaskCategory,
  contextWindow: number,
  overrides?: Readonly<Partial<Record<TaskCategory, CategoryCondenserThreshold>>>,
): number {
  const threshold = resolveCategoryThreshold(category, overrides);
  const baseline = baselineRecentTurns(contextWindow);
  const scaled = Math.round(baseline * threshold.keepRecentMultiplier);
  const floored =
    threshold.keepRecentFloor !== undefined ? Math.max(scaled, threshold.keepRecentFloor) : scaled;
  if (threshold.keepRecentCeiling !== undefined) {
    return Math.min(floored, threshold.keepRecentCeiling);
  }
  return floored;
}

/**
 * Condense the oldest messages into a single summary block.
 *
 * System messages are always preserved at the front. The summary is
 * attached as an assistant message (the model is more likely to retain
 * an assistant-anchored note than a system-anchored one) preceded by a
 * brief user note explaining the condensation.
 *
 * Phase 5.19 (ADR-0134) — when `options.category` is provided AND
 * `options.keepRecent` is undefined, the function derives the
 * `keepRecent` value via `getRecentTurnsBudget(category, contextWindow,
 * overrides)`. An explicit `keepRecent` always wins; a `category` without
 * a `contextWindow` falls through to the 6-message baseline (the
 * pre-5.19 behaviour). Backward-compatible.
 */
export function condense(
  messages: readonly Message[],
  options: CondenseOptions = {},
): CondenseResult {
  return condenseWithSummary(messages, undefined, options);
}

/**
 * Apply the normal message-preserving condensation shape with a summary
 * supplied by an injected model. The recent-turn budget and all accounting
 * remain owned by Forge; only the prose inside the summary is delegated.
 */
export function condenseWithSummary(
  messages: readonly Message[],
  suppliedSummary: string | undefined,
  options: CondenseOptions = {},
): CondenseResult {
  const keepRecent = resolveKeepRecent(options);
  const maxSummaryChars = options.maxSummaryChars ?? DEFAULT_SUMMARY_CHARS;

  if (messages.length <= keepRecent + 1) {
    return {
      messages: messages.slice(),
      summarisedCount: 0,
      removedTokens: 0,
      summaryTokens: 0,
    };
  }

  const systemMessages: Message[] = [];
  let bodyStart = 0;
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (m === undefined) continue;
    if (m.role === 'system') {
      systemMessages.push(m);
      bodyStart = i + 1;
    } else {
      break;
    }
  }

  const body = messages.slice(bodyStart);
  let split = Math.max(0, body.length - keepRecent);
  if (split <= 1) {
    return {
      messages: messages.slice(),
      summarisedCount: 0,
      removedTokens: 0,
      summaryTokens: 0,
    };
  }

  // A tool result is only valid when the assistant tool call that requested
  // it remains in the same prompt. Move a condensation boundary backwards
  // when it would leave the result in the recent slice without its assistant
  // turn. This matters when a provider switch replays a persisted session to
  // a different tool-calling dialect: an orphaned result is rejected as an
  // unknown tool id by providers such as example providers.
  split = safeToolPairBoundary(body, split);
  if (split <= 1) {
    return {
      messages: messages.slice(),
      summarisedCount: 0,
      removedTokens: 0,
      summaryTokens: 0,
    };
  }
  const oldPart = body.slice(0, split);
  const recentPart = body.slice(split);

  const deterministicSummary = buildSummary(oldPart, maxSummaryChars);
  const protectedFacts = collectProtectedUserMessages(oldPart);
  const factLedger =
    protectedFacts.length > 0
      ? `\n\n## User-stated facts (verbatim)\n${protectedFacts.map((fact) => `- ${fact}`).join('\n')}`
      : '';
  const summarySource = suppliedSummary?.trim() || deterministicSummary;
  const summaryText = `${summarySource.slice(0, Math.max(0, maxSummaryChars - factLedger.length)).trimEnd()}${factLedger}`;
  const summaryMessage: Message = {
    role: 'assistant',
    content: `[Conversation summary]\n${summaryText}`,
  };
  const summaryTokens = estimateTokens(summaryMessage.content).tokens;

  let removedTokens = 0;
  for (const m of oldPart) {
    removedTokens += estimateTokens(m.content).tokens;
  }

  return {
    messages: [...systemMessages, summaryMessage, ...recentPart],
    summarisedCount: oldPart.length,
    removedTokens,
    summaryTokens,
  };
}

function safeToolPairBoundary(messages: readonly Message[], split: number): number {
  let boundary = split;
  while (boundary > 0) {
    const firstRecent = messages[boundary];
    if (firstRecent?.role !== 'tool' || firstRecent.toolCallId === undefined) break;

    let assistantIndex = -1;
    for (let index = boundary - 1; index >= 0; index -= 1) {
      const candidate = messages[index];
      if (
        candidate?.role === 'assistant' &&
        candidate.toolCalls?.some((call) => call.id === firstRecent.toolCallId)
      ) {
        assistantIndex = index;
        break;
      }
    }
    if (assistantIndex < 0) break;
    boundary = assistantIndex;
  }
  return boundary;
}

/**
 * User-authored turns that must remain verbatim in a model-backed summary.
 * Keeping the original text is intentionally conservative: a summariser may
 * paraphrase assistant/tool output, but it cannot silently lose a user
 * constraint, identifier, date, or preference.
 */
export function collectProtectedUserMessages(
  messages: readonly Message[],
  keepRecent?: number,
): readonly string[] {
  const body = messages.filter((message) => message.role !== 'system');
  const source =
    keepRecent === undefined ? body : body.slice(0, Math.max(0, body.length - keepRecent));
  return source
    .filter(
      (message) =>
        message.role === 'user' &&
        message.content.trim().length > 0 &&
        looksLikeUserFact(message.content),
    )
    .map((message) => message.content.trim());
}

const USER_FACT_CUES =
  /\b(deadline|must|need|needs|required|requires|using|uses|use|is|are|has|have|named|called|setting|target|budget|prefer|avoid|version|region|residency|stack|database|processor|hardware|model)\b/i;

function looksLikeUserFact(content: string): boolean {
  if (USER_FACT_CUES.test(content)) return true;
  const tokens = content.trim().split(/\s+/).slice(1);
  return tokens.some((token) => /^[A-Z][A-Za-z0-9.-]{2,}[,:.]?$/.test(token));
}

/**
 * Resolve the effective `keepRecent` value for a `condense()` call.
 * Pure; lifted out of `condense()` so the eval harness fixtures can drive
 * it directly with the same precedence rules.
 *
 * Precedence:
 *   1. explicit `options.keepRecent` (caller wins)
 *   2. `options.category` + `options.contextWindow` →
 *      `getRecentTurnsBudget()` (Phase 5.19, ADR-0134)
 *   3. default 6-turn baseline (pre-5.19 behaviour)
 */
function resolveKeepRecent(options: CondenseOptions): number {
  if (options.keepRecent !== undefined) {
    return options.keepRecent;
  }
  if (options.category !== undefined && options.contextWindow !== undefined) {
    return getRecentTurnsBudget(options.category, options.contextWindow, options.categoryOverrides);
  }
  return DEFAULT_KEEP_RECENT;
}

/**
 * Strip old tool results to a short status placeholder. Leaves the most
 * recent `keepRecent` tool results intact. Useful when context is tight
 * but you don't want to drop the assistant's tool-use history entirely.
 */
export function compressToolResults(
  messages: readonly Message[],
  options: CondenseOptions = {},
): { messages: readonly Message[]; stripped: number; removedTokens: number } {
  const keepRecent = options.keepRecent ?? TOOL_RESULT_STRIP_THRESHOLD;

  const toolIndices: number[] = [];
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (m !== undefined && m.role === 'tool') {
      toolIndices.push(i);
    }
  }
  if (toolIndices.length <= keepRecent) {
    return { messages: messages.slice(), stripped: 0, removedTokens: 0 };
  }
  const stripUpTo = toolIndices.length - keepRecent;
  const indicesToStrip = new Set(toolIndices.slice(0, stripUpTo));

  const out: Message[] = [];
  let removedTokens = 0;
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (m === undefined) continue;
    if (indicesToStrip.has(i) && m.content.length > 80) {
      removedTokens += estimateTokens(m.content).tokens;
      out.push({ ...m, content: STALE_TOOL_RESULT_PLACEHOLDER });
    } else {
      out.push(m);
    }
  }

  return { messages: out, stripped: stripUpTo, removedTokens };
}

/**
 * Role-aware eviction (`B4`): strip reasoning traces (`thinking` and
 * `reasoningDetails`) from older assistant turns before touching tool outputs
 * or message prose. Keeps the most recent `keepRecent` assistant reasoning
 * turns intact.
 */
export function evictStaleReasoningTraces(
  messages: readonly Message[],
  keepRecent = 2,
): {
  readonly messages: readonly Message[];
  readonly evictedCount: number;
  readonly removedTokens: number;
} {
  const reasoningIndices: number[] = [];
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (
      m?.role === 'assistant' &&
      ((m.thinking !== undefined && m.thinking.length > 0) ||
        (m.reasoningDetails !== undefined && m.reasoningDetails.length > 0))
    ) {
      reasoningIndices.push(i);
    }
  }
  if (reasoningIndices.length <= keepRecent) {
    return { messages: messages.slice(), evictedCount: 0, removedTokens: 0 };
  }
  const evictSet = new Set(reasoningIndices.slice(0, reasoningIndices.length - keepRecent));
  let removedTokens = 0;
  let evictedCount = 0;
  const out = messages.map((m, idx) => {
    if (!evictSet.has(idx)) return m;
    const reasoningText = m.thinking ?? '';
    const detailsText = m.reasoningDetails ? JSON.stringify(m.reasoningDetails) : '';
    removedTokens += estimateTokens(reasoningText + detailsText).tokens;
    evictedCount += 1;
    const { thinking: _thinking, reasoningDetails: _rd, ...withoutReasoning } = m;
    return withoutReasoning;
  });
  return { messages: out, evictedCount, removedTokens };
}

/**
 * Observed-reuse-aware retention (`B5`): identify `toolCallId`s whose arguments
 * (such as file paths) or tool-call IDs are referenced by later turns in the
 * trajectory so rolling tool-result drop preserves reused outputs longer than
 * unreferenced one-off outputs.
 */
export function collectReusedToolCallIds(messages: readonly Message[]): ReadonlySet<string> {
  const reused = new Set<string>();
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    if (msg?.role !== 'assistant' || !msg.toolCalls || msg.toolCalls.length === 0) continue;
    for (const call of msg.toolCalls) {
      const needles: string[] = [call.id];
      const args = call.input;
      if (args !== null && typeof args === 'object') {
        const record = args as Record<string, unknown>;
        if (typeof record.path === 'string' && record.path.trim().length >= 3) {
          needles.push(record.path.trim());
        }
        if (Array.isArray(record.paths)) {
          for (const p of record.paths) {
            if (typeof p === 'string' && p.trim().length >= 3) {
              needles.push(p.trim());
            }
          }
        }
      }
      // Look ahead beyond the immediate tool-result turn
      for (let j = i + 2; j < messages.length; j += 1) {
        const later = messages[j];
        if (!later || later.role === 'tool') continue;
        const text = `${later.content} ${later.toolCalls ? JSON.stringify(later.toolCalls) : ''}`;
        if (needles.some((needle) => text.includes(needle))) {
          reused.add(call.id);
          break;
        }
      }
    }
  }
  return reused;
}

/**
 * Rolling tool-result drop (`B3` + `B5`): replace stale bulky `role: 'tool'`
 * outputs outside the recent window with a compact receipt stub without
 * rewriting the message prefix or summarising user constraints. Unreferenced
 * tool outputs are dropped before observed-reused tool outputs (`B5`).
 */
export function rollingDropToolResults(
  messages: readonly Message[],
  options: {
    readonly keepRecent?: number;
    readonly minChars?: number;
    readonly maxDropCount?: number;
  } = {},
): {
  readonly messages: readonly Message[];
  readonly droppedCount: number;
  readonly preservedReusedCount: number;
  readonly removedTokens: number;
} {
  const keepRecent = options.keepRecent ?? 2;
  const minChars = options.minChars ?? 240;
  const allToolIndices: number[] = [];
  for (let i = 0; i < messages.length; i += 1) {
    if (messages[i]?.role === 'tool') {
      allToolIndices.push(i);
    }
  }
  if (allToolIndices.length <= keepRecent) {
    return {
      messages: messages.slice(),
      droppedCount: 0,
      preservedReusedCount: 0,
      removedTokens: 0,
    };
  }
  const droppable = allToolIndices.slice(0, allToolIndices.length - keepRecent).filter((idx) => {
    const m = messages[idx];
    return (
      m !== undefined &&
      m.content.length > minChars &&
      !m.content.startsWith('[tool output dropped from active context')
    );
  });
  if (droppable.length === 0) {
    return {
      messages: messages.slice(),
      droppedCount: 0,
      preservedReusedCount: 0,
      removedTokens: 0,
    };
  }
  const reusedIds = collectReusedToolCallIds(messages);
  const unreferenced: number[] = [];
  const reused: number[] = [];
  for (const idx of droppable) {
    const callId = messages[idx]?.toolCallId;
    if (callId !== undefined && reusedIds.has(callId)) {
      reused.push(idx);
    } else {
      unreferenced.push(idx);
    }
  }
  const maxDrops =
    options.maxDropCount ?? (unreferenced.length > 0 ? unreferenced.length : droppable.length);
  const ordered = [...unreferenced, ...reused].slice(0, maxDrops);
  const dropSet = new Set(ordered);
  const preservedReusedCount = reused.filter((idx) => !dropSet.has(idx)).length;

  let removedTokens = 0;
  let droppedCount = 0;
  const out = messages.map((m, idx) => {
    if (!dropSet.has(idx)) return m;
    const receiptId = m.toolCallId ?? `msg-${idx}`;
    const stub = `[tool output dropped from active context (${m.content.length} bytes); receipt ${receiptId} — re-read with \`read\` or \`grep\` on \`.miton/tool-output/${receiptId}.log\`]`;
    removedTokens += Math.max(0, estimateTokens(m.content).tokens - estimateTokens(stub).tokens);
    droppedCount += 1;
    return { ...m, content: stub };
  });

  return {
    messages: out,
    droppedCount,
    preservedReusedCount,
    removedTokens,
  };
}

/**
 * Trim a system prompt to the most useful lines. Useful for projects
 * with very long AGENTS.md / CLAUDE.md style context.
 */
export function compressSystemPrompt(
  systemPrompt: string,
  maxLines: number = SYSTEM_PROMPT_MAX_LINES,
): { system: string; removedLines: number; removedTokens: number } {
  const lines = systemPrompt.split(/\r?\n/);
  if (lines.length <= maxLines) {
    return { system: systemPrompt, removedLines: 0, removedTokens: 0 };
  }
  const kept = lines.slice(0, maxLines);
  const removedLines = lines.length - maxLines;
  const removedTokens = estimateTokens(lines.slice(maxLines).join('\n')).tokens;
  const truncated = kept.join('\n');
  const note = `# Forge truncated ${removedLines} of ${lines.length} lines from the system prompt to stay under the context budget.`;
  return {
    system: `${truncated}\n${note}`,
    removedLines,
    removedTokens,
  };
}

/**
 * Trim a system prompt without ever removing its core.
 *
 * Prompt/tool audit (P-01). Both functions above cut from the tail by line
 * count or token count, which was safe only as long as nothing important lived
 * at the end. It did not: the composer prepended framing blocks in front of
 * the agent's identity, tool inventory and behavioural contracts, so a 60-line
 * cap on a mid-context model removed exactly the part that tells the model
 * what it is and what it may do — while the 40+ tool schemas still went on the
 * wire. The model kept its mode framing, lost its capabilities, and had no way
 * to report that it had.
 *
 * `core` is the span the composer marked as never-droppable. Everything after
 * it is trimmed from the tail as before. If the core alone already exceeds the
 * budget it is returned whole: a prompt over budget is a routing problem, and
 * shipping a truncated contract is worse than shipping a large one.
 */
export function compressSystemPromptPreservingCore(
  systemPrompt: string,
  core: string,
  maxAllowedTokens: number,
): { system: string; removedLines: number; removedTokens: number } {
  const trimmedCore = core.trim();
  if (trimmedCore.length === 0 || !systemPrompt.startsWith(trimmedCore)) {
    // No declared core, or the prompt was rebuilt after composition and no
    // longer starts with it — fall back to the plain token-limited trim rather
    // than guessing at a boundary.
    return compressSystemPromptToTokenLimit(systemPrompt, maxAllowedTokens);
  }

  const totalTokens = estimateTokens(systemPrompt).tokens;
  if (totalTokens <= maxAllowedTokens) {
    return { system: systemPrompt, removedLines: 0, removedTokens: 0 };
  }

  const coreTokens = estimateTokens(trimmedCore).tokens;
  const remainder = systemPrompt.slice(trimmedCore.length);
  if (coreTokens >= maxAllowedTokens) {
    const removedLines = remainder.split(/\r?\n/).length - 1;
    return {
      system: trimmedCore,
      removedLines: Math.max(0, removedLines),
      removedTokens: Math.max(0, totalTokens - coreTokens),
    };
  }

  const trimmedRemainder = compressSystemPromptToTokenLimit(
    remainder,
    maxAllowedTokens - coreTokens,
  );
  return {
    system: `${trimmedCore}${trimmedRemainder.system}`,
    removedLines: trimmedRemainder.removedLines,
    removedTokens: trimmedRemainder.removedTokens,
  };
}

/**
 * Truncate system prompt lines until the total estimated system prompt tokens
 * are capped at a specific token limit.
 */
export function compressSystemPromptToTokenLimit(
  systemPrompt: string,
  maxAllowedTokens: number,
): { system: string; removedLines: number; removedTokens: number } {
  const lines = systemPrompt.split(/\r?\n/);
  const totalTokens = estimateTokens(systemPrompt).tokens;
  if (totalTokens <= maxAllowedTokens) {
    return { system: systemPrompt, removedLines: 0, removedTokens: 0 };
  }

  const kept = lines.slice();
  while (kept.length > 0) {
    const candidate = kept.join('\n');
    if (estimateTokens(candidate).tokens <= maxAllowedTokens) {
      break;
    }
    kept.pop();
  }

  const removedLines = lines.length - kept.length;
  const removedTokens = estimateTokens(lines.slice(kept.length).join('\n')).tokens;
  const truncated = kept.join('\n');
  const note = `# Forge truncated ${removedLines} of ${lines.length} lines from the system prompt to stay under the context budget.`;
  return {
    system: truncated ? `${truncated}\n${note}` : note,
    removedLines,
    removedTokens,
  };
}

export interface CompressionResult {
  readonly messages: readonly Message[];
  readonly system?: string;
  readonly summary: {
    readonly summarisedMessages: number;
    readonly strippedToolResults: number;
    readonly trimmedSystemLines: number;
    readonly removedTokens: number;
    /**
     * Phase 5.15 (ADR-0131) — number of `role: 'tool'` messages rewritten
     * to a back-reference placeholder (token-dedup pass).
     */
    readonly deduplicatedToolResults: number;
    /**
     * Phase 5.15 — number of opaque base64 / data-URL payload runs replaced
     * with a digest-bearing placeholder.
     */
    readonly shrunkPayloads: number;
    /**
     * Phase 5.15 — total opaque bytes replaced across the shrunk payload pass.
     */
    readonly removedBytes: number;
  };
  readonly perMessage: readonly TokenEstimate[];
}

/**
 * Options forwarded to the Phase 5.15 payload-shrinking passes inside
 * `compress()`. Defaults are opt-out (enabled) and conservative
 * (non-aggressive). The Advanced Agora level disclosure in
 * `apps/desktop/src/components/settings/PayloadShrinkingPanel.tsx`
 * exposes both knobs.
 */
export interface PayloadShrinkPipelineOptions {
  readonly enabled?: boolean;
  readonly aggressive?: boolean;
  readonly dedupeOptions?: DedupeToolResultsOptions;
  readonly shrinkOptions?: ShrinkOpaquePayloadsOptions;
}

/**
 * One-shot compression pass. Applies the four-stage pipeline in the order
 * defined by ADR-0131 §5.15.3:
 *
 *   1. `shrinkOpaquePayloads`   — replaces long base64 / data-URL runs with a
 *                                 digest-bearing placeholder. Cheap, no info loss
 *                                 beyond a digest.
 *   2. `dedupeToolResults`      — replaces duplicate `role: 'tool'` messages
 *                                 with a back-reference to the earliest
 *                                 identical content. Cheap, preserves
 *                                 pairing invariant.
 *   3. `compressToolResults`    — strips old tool results to a placeholder
 *                                 (existing age-based pass; runs after dedup
 *                                 so the placeholder itself never collides).
 *   4. `condense`               — summarises the oldest messages into a single
 *                                 assistant-anchored note. The summary benefits
 *                                 from the three reductions above.
 *   5. `compressSystemPrompt`   — trims a long system prompt to its essential
 *                                 lines. Budget computed against the final,
 *                                 reduced message array.
 *
 * Each pass is skipped if the input is already within the supplied `maxTokens`
 * budget.
 */
export function compress(input: {
  readonly messages: readonly Message[];
  readonly system?: string;
  readonly keepRecent?: number;
  readonly maxTokens?: number;
  readonly routeDecision?: RoutingDecision | null;
  readonly treasuryHeadroom?: SharedSpendHeadroom | null;
  readonly payloadShrink?: PayloadShrinkPipelineOptions | null;
  /**
   * Phase 5.19 (ADR-0134) — routing category to thread into the secondary
   * `condense()` pass so the recent-turns budget honours the per-category
   * table. Pass `null` to fall through to the 6-message baseline.
   */
  readonly category?: TaskCategory | null;
  /**
   * Phase 5.19 (ADR-0134) — per-category threshold overrides forwarded
   * from `useSettingsStore.taskCondenserOverrides`. An undefined entry
   * falls through to the heuristic table.
   */
  readonly categoryOverrides?: Readonly<Partial<Record<TaskCategory, CategoryCondenserThreshold>>>;
  /**
   * Prompt/tool audit (P-01) — the leading span of `system` that must survive
   * every trim: agent identity, tool inventory, behavioural contracts, plan
   * contract, workspace root and mode. Supplied by the host composer. When
   * absent, trimming falls back to the old tail-first behaviour.
   */
  readonly systemCore?: string;
}): CompressionResult {
  const keepRecent = input.keepRecent ?? 6;
  let workingMessages: readonly Message[] = input.messages;
  let workingSystem = input.system;
  let summarisedMessages = 0;
  let strippedToolResults = 0;
  let trimmedSystemLines = 0;
  let removedTokens = 0;
  let deduplicatedToolResults = 0;
  let shrunkPayloads = 0;
  let removedBytes = 0;

  const contextWindow =
    input.routeDecision?.candidate?.profile?.contextWindow ??
    input.maxTokens ??
    UNKNOWN_CONTEXT_WINDOW_TOKENS;
  const isAggressive = contextWindow < 32000 || input.treasuryHeadroom?.status === 'critical';
  const isRelaxed = contextWindow >= 200000;

  if (isAggressive && workingSystem !== undefined) {
    // Aggressive means a sub-32k window — every local model. Capping the
    // system prompt at a quarter of the window is right; cutting the agent's
    // contract to get there is not, so the core is held back from the trim.
    const capTokens = Math.floor(0.25 * contextWindow);
    const trimmed = compressSystemPromptPreservingCore(
      workingSystem,
      input.systemCore ?? '',
      capTokens,
    );
    if (trimmed.removedLines > 0) {
      workingSystem = trimmed.system;
      trimmedSystemLines = trimmed.removedLines;
      removedTokens += trimmed.removedTokens;
    }
  }

  // Phase 5.15 (ADR-0131) — payload-shrinking pre-passes run unconditionally
  // when the user has not opted out. Each pass is a no-op on inputs it
  // doesn't apply to (empty arrays, no duplicates, no opaque bytes), so the
  // default `enabled: true` posture has near-zero cost on cool conversations.
  // The kill-switch (`payloadShrink.enabled === false`) preserves the
  // raw stream for users who audit for legal / security reasons.
  const shrinkEnabled = input.payloadShrink?.enabled ?? true;
  if (shrinkEnabled && workingMessages.length > 0) {
    const shrinkAggressive = input.payloadShrink?.aggressive ?? false;
    const shrinkPass = shrinkOpaquePayloads(workingMessages, {
      ...(input.payloadShrink?.shrinkOptions ?? {}),
      minBase64Bytes: shrinkAggressive ? 512 : undefined,
    });
    if (shrinkPass.shrunkPayloadCount > 0) {
      workingMessages = shrinkPass.messages;
      shrunkPayloads = shrinkPass.shrunkPayloadCount;
      removedBytes = shrinkPass.removedBytes;
      removedTokens += shrinkPass.removedTokens;
    }

    const dedupeKeepRecent = shrinkAggressive
      ? 0
      : (input.payloadShrink?.dedupeOptions?.keepRecent ?? 2);
    const dedupePass = dedupeToolResults(workingMessages, { keepRecent: dedupeKeepRecent });
    if (dedupePass.removedCount > 0) {
      workingMessages = dedupePass.messages;
      deduplicatedToolResults = dedupePass.removedCount;
      removedTokens += dedupePass.removedTokens;
    }
  }

  if (input.maxTokens !== undefined) {
    let current = estimateContext(workingMessages, workingSystem);
    if (current > input.maxTokens) {
      // Phase 2 (B4) — Role-aware eviction: evict older reasoning traces before
      // touching tool outputs or message prose.
      const reasoningPass = evictStaleReasoningTraces(workingMessages, 2);
      if (reasoningPass.evictedCount > 0) {
        workingMessages = reasoningPass.messages;
        removedTokens += reasoningPass.removedTokens;
        current = estimateContext(workingMessages, workingSystem);
      }
    }
    if (current > input.maxTokens) {
      // Phase 2 (B3 + B5) — Rolling tool-result drop with observed-reuse retention:
      // replace stale bulky tool results outside the recent window with receipt stubs
      // while keeping unreferenced outputs ahead of reused ones.
      const rollingPass = rollingDropToolResults(workingMessages, { keepRecent: 2 });
      if (rollingPass.droppedCount > 0) {
        workingMessages = rollingPass.messages;
        strippedToolResults += rollingPass.droppedCount;
        removedTokens += rollingPass.removedTokens;
        current = estimateContext(workingMessages, workingSystem);
      }
    }
    if (current > input.maxTokens) {
      const toolPass = compressToolResults(workingMessages, { keepRecent: 2 });
      if (toolPass.stripped > 0) {
        workingMessages = toolPass.messages;
        strippedToolResults += toolPass.stripped;
        removedTokens += toolPass.removedTokens;
        current = estimateContext(workingMessages, workingSystem);
      }
    }
    if (current > input.maxTokens) {
      // Phase 5.19 (ADR-0134) — thread the routing category + per-category
      // overrides into the secondary `condense()` pass. When an explicit
      // `keepRecent` is set on the input, it wins per the precedence rule
      // in `condense()`; otherwise the per-category table drives the
      // recent-turns budget.
      const condensePass = condense(workingMessages, {
        keepRecent,
        ...(input.category !== undefined && input.category !== null
          ? {
              category: input.category,
              contextWindow: input.maxTokens,
              ...(input.categoryOverrides !== undefined
                ? { categoryOverrides: input.categoryOverrides }
                : {}),
            }
          : {}),
      });
      if (condensePass.summarisedCount > 0) {
        workingMessages = condensePass.messages;
        summarisedMessages = condensePass.summarisedCount;
        removedTokens += condensePass.removedTokens - condensePass.summaryTokens;
        current = estimateContext(workingMessages, workingSystem);
      }
    }
    if (current > input.maxTokens && workingSystem !== undefined && !isAggressive && !isRelaxed) {
      // The 32k–200k band: most mid-tier hosted models. This is the branch
      // that used to keep the first 60 lines and drop the rest, which on the
      // old prepend-ordered prompt meant keeping the framing and deleting the
      // contract. The budget stays what it was — the tokens in
      // `SYSTEM_PROMPT_MAX_LINES` lines — but the core is now spent first.
      const lineBudgetTokens = estimateTokens(
        workingSystem.split(/\r?\n/).slice(0, SYSTEM_PROMPT_MAX_LINES).join('\n'),
      ).tokens;
      const trimmed = compressSystemPromptPreservingCore(
        workingSystem,
        input.systemCore ?? '',
        lineBudgetTokens,
      );
      if (trimmed.removedLines > 0) {
        workingSystem = trimmed.system;
        trimmedSystemLines = trimmed.removedLines;
        removedTokens += trimmed.removedTokens;
      }
    }
  }

  const perMessage = workingMessages.map((m) => estimateTokens(m.content));
  return {
    messages: workingMessages,
    system: workingSystem,
    summary: {
      summarisedMessages,
      strippedToolResults,
      trimmedSystemLines,
      removedTokens,
      deduplicatedToolResults,
      shrunkPayloads,
      removedBytes,
    },
    perMessage,
  };
}

function estimateContext(messages: readonly Message[], system: string | undefined): number {
  let total = 0;
  for (const m of messages) {
    total += estimateTokens(m.content).tokens;
    if (m.thinking !== undefined && m.thinking.length > 0) {
      total += estimateTokens(m.thinking).tokens;
    }
    if (m.reasoningDetails !== undefined && m.reasoningDetails.length > 0) {
      total += estimateTokens(JSON.stringify(m.reasoningDetails)).tokens;
    }
  }
  if (system !== undefined) {
    total += estimateTokens(system).tokens;
  }
  return total;
}

function buildSummary(messages: readonly Message[], maxChars: number): string {
  const lines: string[] = [];
  let chars = 0;
  for (const m of messages) {
    if (chars >= maxChars) {
      lines.push('…');
      break;
    }
    const head = m.content.length > 120 ? `${m.content.slice(0, 120)}…` : m.content;
    const line = `- [${m.role}] ${head.replace(/\s+/g, ' ').trim()}`;
    if (chars + line.length > maxChars) {
      lines.push('…');
      break;
    }
    lines.push(line);
    chars += line.length;
  }
  return lines.join('\n');
}
