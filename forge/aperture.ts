import {
  estimateTokens,
  adjustForMessageRole,
  SYSTEM_PROMPT_OVERHEAD_TOKENS,
  TOOL_DEFINITION_TOKENS_PER,
} from './tokens';
import {
  classifyPressure,
  DEFAULT_THRESHOLDS,
  type PressureLevel,
  type PressureThresholds,
} from './limits';

export type ContextCategory =
  'system' | 'gnosis' | 'tools' | 'history' | 'toolResults' | 'arts' | 'daemons';

export const CONTEXT_CATEGORIES: readonly ContextCategory[] = [
  'system',
  'gnosis',
  'tools',
  'history',
  'toolResults',
  'arts',
  'daemons',
];

const DROPPABLE_CATEGORIES: ReadonlySet<ContextCategory> = new Set<ContextCategory>([
  'gnosis',
  'tools',
  'history',
  'toolResults',
]);

const STABLE_START_MARKER = '=== STATIC CONTEXT';
const STABLE_END_MARKER = '=== END STABLE CONTEXT ===';
const VOLATILE_START_MARKER = '=== SESSION STATUS';
const VOLATILE_END_MARKER = '=== END SESSION STATUS ===';

/**
 * Categories `applyDrop` knows how to remove. Wider than
 * {@link DROPPABLE_CATEGORIES}, which is the set Aperture will *suggest*
 * dropping — `system` can be dropped on explicit request but is never
 * suggested, and both must be reported in `droppedCategories`.
 */
const APPLIABLE_CATEGORIES: ReadonlySet<ContextCategory> = new Set<ContextCategory>([
  ...DROPPABLE_CATEGORIES,
  'system',
]);

export interface ContextSegment {
  readonly category: ContextCategory;
  readonly tokens: number;
  readonly messageCount: number;
  readonly droppable: boolean;
}

/**
 * Minimal message shape Aperture measures. Callers pass their own richer
 * message type (e.g. `Message` with `toolCalls` / `toolCallId` / `images`);
 * {@link applyDrop} is generic over it and returns the *original* objects so
 * no provider-critical field is lost on the way back out.
 */
export interface ApertureMessage {
  readonly role: string;
  readonly content: string;
  /** Present on assistant turns that requested tools — must stay paired with tool results. */
  readonly toolCalls?: readonly unknown[];
}

export interface ContextBreakdown {
  readonly segments: readonly ContextSegment[];
  readonly totalTokens: number;
  readonly contextWindow: number;
  readonly utilisation: number;
  readonly pressure: PressureLevel;
}

export interface ApertureInput<M extends ApertureMessage = ApertureMessage> {
  readonly system?: string;
  readonly stableStaticContext?: string;
  readonly volatileStaticContext?: string;
  readonly messages: readonly M[];
  readonly toolCount: number;
  readonly contextWindow: number;
  readonly thresholds?: PressureThresholds;
}

export interface DropResult<M extends ApertureMessage = ApertureMessage> {
  readonly system?: string;
  readonly stableStaticContext?: string;
  readonly volatileStaticContext?: string;
  readonly messages: readonly M[];
  readonly toolCount: number;
  readonly removedTokens: number;
  readonly droppedCategories: readonly ContextCategory[];
}

export interface DropSuggestion {
  readonly category: ContextCategory;
  readonly estimatedSavings: number;
  readonly reason: string;
}

interface GnosisExtraction {
  readonly gnosisText: string;
  readonly remainder: string;
}

function extractBlock(
  text: string,
  startMarker: string,
  endMarker: string,
): { block: string; rest: string } | null {
  const start = text.indexOf(startMarker);
  if (start === -1) return null;
  const end = text.indexOf(endMarker, start);
  if (end === -1) return null;
  const blockEnd = end + endMarker.length;
  return {
    block: text.slice(start, blockEnd),
    rest: (text.slice(0, start) + text.slice(blockEnd)).trim(),
  };
}

function extractGnosis(system: string): GnosisExtraction {
  let gnosisText = '';
  let remainder = system;

  const stable = extractBlock(remainder, STABLE_START_MARKER, STABLE_END_MARKER);
  if (stable !== null) {
    gnosisText = stable.block;
    remainder = stable.rest;
  }

  const volatile = extractBlock(remainder, VOLATILE_START_MARKER, VOLATILE_END_MARKER);
  if (volatile !== null) {
    gnosisText = gnosisText !== '' ? `${gnosisText}\n\n${volatile.block}` : volatile.block;
    remainder = volatile.rest;
  }

  remainder = remainder.replace(/^---\s*/m, '').trim();

  return { gnosisText, remainder };
}

function measureMessages(
  messages: readonly ApertureMessage[],
  roles: ReadonlySet<string>,
): { tokens: number; count: number } {
  let tokens = 0;
  let count = 0;
  for (const m of messages) {
    if (!roles.has(m.role)) continue;
    const role =
      m.role === 'tool' || m.role === 'user' || m.role === 'assistant' || m.role === 'system'
        ? m.role
        : 'user';
    // Callers may hand us richer message types whose `content` is not a plain
    // string at runtime (structured / multimodal blocks). Measure the payload
    // rather than dropping it.
    const content = typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
    tokens += adjustForMessageRole(content, role);
    count += 1;
  }
  return { tokens, count };
}

export function categoriseContext(input: ApertureInput): ContextBreakdown {
  const thresholds = input.thresholds ?? DEFAULT_THRESHOLDS;

  let gnosisText = '';
  let systemText = input.system ?? '';

  if (input.stableStaticContext !== undefined || input.volatileStaticContext !== undefined) {
    const parts: string[] = [];
    if (input.stableStaticContext !== undefined && input.stableStaticContext !== '') {
      parts.push(input.stableStaticContext);
    }
    if (input.volatileStaticContext !== undefined && input.volatileStaticContext !== '') {
      parts.push(input.volatileStaticContext);
    }
    gnosisText = parts.join('\n\n');
  } else if (systemText !== '') {
    const extracted = extractGnosis(systemText);
    gnosisText = extracted.gnosisText;
    systemText = extracted.remainder;
  }

  const systemTokens =
    systemText !== '' ? estimateTokens(systemText).tokens + SYSTEM_PROMPT_OVERHEAD_TOKENS : 0;
  const gnosisTokens = gnosisText !== '' ? estimateTokens(gnosisText).tokens : 0;
  const toolTokens = input.toolCount * TOOL_DEFINITION_TOKENS_PER;

  const historyRoles = new Set(['user', 'assistant']);
  const history = measureMessages(input.messages, historyRoles);

  const toolResultRoles = new Set(['tool']);
  const toolResults = measureMessages(input.messages, toolResultRoles);

  const segments: ContextSegment[] = [
    { category: 'system', tokens: systemTokens, messageCount: 0, droppable: false },
    {
      category: 'gnosis',
      tokens: gnosisTokens,
      messageCount: 0,
      droppable: DROPPABLE_CATEGORIES.has('gnosis'),
    },
    {
      category: 'tools',
      tokens: toolTokens,
      messageCount: 0,
      droppable: DROPPABLE_CATEGORIES.has('tools'),
    },
    {
      category: 'history',
      tokens: history.tokens,
      messageCount: history.count,
      droppable: DROPPABLE_CATEGORIES.has('history'),
    },
    {
      category: 'toolResults',
      tokens: toolResults.tokens,
      messageCount: toolResults.count,
      droppable: DROPPABLE_CATEGORIES.has('toolResults'),
    },
    { category: 'arts', tokens: 0, messageCount: 0, droppable: false },
    { category: 'daemons', tokens: 0, messageCount: 0, droppable: false },
  ];

  const totalTokens = segments.reduce((sum, s) => sum + s.tokens, 0);
  const utilisation = input.contextWindow > 0 ? totalTokens / input.contextWindow : 0;
  const pressure = classifyPressure(totalTokens, input.contextWindow, thresholds);

  return { segments, totalTokens, contextWindow: input.contextWindow, utilisation, pressure };
}

/**
 * Removes the requested categories from an Aperture input.
 *
 * Generic over the caller's message type: history / tool-result drops filter
 * the array, but surviving messages are returned **by reference**, so fields
 * Aperture does not model (tool calls, tool-call ids, images, model name)
 * survive the round trip and the result stays a valid provider payload.
 */
export function applyDrop<M extends ApertureMessage>(
  input: ApertureInput<M>,
  categories: readonly ContextCategory[],
): DropResult<M> {
  const dropSet = new Set(categories);
  const before = categoriseContext(input);

  let system = input.system;
  let stableStaticContext = input.stableStaticContext;
  let volatileStaticContext = input.volatileStaticContext;
  let messages = input.messages;
  let toolCount = input.toolCount;

  if (dropSet.has('gnosis')) {
    if (stableStaticContext !== undefined || volatileStaticContext !== undefined) {
      stableStaticContext = undefined;
      volatileStaticContext = undefined;
    } else if (system !== undefined && system !== '') {
      system = extractGnosis(system).remainder || undefined;
    }
  }

  if (dropSet.has('system')) {
    if (stableStaticContext !== undefined || volatileStaticContext !== undefined) {
      if (dropSet.has('gnosis')) {
        system = undefined;
        stableStaticContext = undefined;
        volatileStaticContext = undefined;
      } else {
        const gnosisParts: string[] = [];
        if (stableStaticContext) gnosisParts.push(stableStaticContext);
        if (volatileStaticContext) gnosisParts.push(volatileStaticContext);
        system = gnosisParts.length > 0 ? gnosisParts.join('\n\n') : undefined;
        stableStaticContext = undefined;
        volatileStaticContext = undefined;
      }
    } else if (system !== undefined && system !== '') {
      if (dropSet.has('gnosis')) {
        system = undefined;
      } else {
        system = extractGnosis(system).gnosisText || undefined;
      }
    }
  }

  if (dropSet.has('tools')) {
    toolCount = 0;
  }

  if (dropSet.has('history')) {
    messages = messages.filter((m) => m.role !== 'user' && m.role !== 'assistant');
  }

  if (dropSet.has('toolResults')) {
    // Dropping tool messages without clearing assistant.toolCalls leaves an
    // unpaired history the provider rejects. Strip both together.
    messages = messages.map((m) => {
      if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
        const { toolCalls: _removed, ...rest } = m;
        return rest as M;
      }
      return m;
    });
    messages = messages.filter((m) => m.role !== 'tool');
  }

  const afterInput: ApertureInput<M> = {
    ...input,
    system,
    stableStaticContext,
    volatileStaticContext,
    messages,
    toolCount,
  };
  const after = categoriseContext(afterInput);
  const removedTokens = Math.max(0, before.totalTokens - after.totalTokens);

  const droppedCategories = CONTEXT_CATEGORIES.filter(
    (c) => dropSet.has(c) && APPLIABLE_CATEGORIES.has(c),
  );

  return {
    system,
    stableStaticContext,
    volatileStaticContext,
    messages,
    toolCount,
    removedTokens,
    droppedCategories,
  };
}

export function shouldSuggestDrop(breakdown: ContextBreakdown): readonly DropSuggestion[] {
  if (breakdown.pressure !== 'hard' && breakdown.pressure !== 'critical') {
    return [];
  }

  const suggestions: DropSuggestion[] = [];
  for (const segment of breakdown.segments) {
    if (!segment.droppable || segment.tokens === 0) continue;
    const pct =
      breakdown.totalTokens > 0 ? Math.round((segment.tokens / breakdown.totalTokens) * 100) : 0;
    suggestions.push({
      category: segment.category,
      estimatedSavings: segment.tokens,
      reason: `${segment.category} occupies ${pct}% of the context window`,
    });
  }

  suggestions.sort((a, b) => b.estimatedSavings - a.estimatedSavings);
  return suggestions;
}

export function formatBreakdown(breakdown: ContextBreakdown): string {
  const lines: string[] = [];
  lines.push(
    `Context: ${breakdown.totalTokens.toLocaleString()} / ${breakdown.contextWindow.toLocaleString()} tokens (${Math.round(breakdown.utilisation * 100)}%) — ${breakdown.pressure}`,
  );
  lines.push('');

  const active = breakdown.segments.filter((s) => s.tokens > 0);
  for (const segment of active) {
    const pct =
      breakdown.totalTokens > 0 ? Math.round((segment.tokens / breakdown.totalTokens) * 100) : 0;
    const dropTag = segment.droppable ? ' [droppable]' : '';
    const countTag = segment.messageCount > 0 ? ` (${segment.messageCount} msgs)` : '';
    lines.push(
      `  ${segment.category}: ${segment.tokens.toLocaleString()} tokens (${pct}%)${countTag}${dropTag}`,
    );
  }

  const suggestions = shouldSuggestDrop(breakdown);
  if (suggestions.length > 0) {
    lines.push('');
    lines.push('Suggested drops:');
    for (const s of suggestions) {
      lines.push(`  - ${s.category}: ~${s.estimatedSavings.toLocaleString()} tokens — ${s.reason}`);
    }
  }

  return lines.join('\n');
}
