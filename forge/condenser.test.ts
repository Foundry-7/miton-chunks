/**
 * Phase 5.19 (ADR-0134) — colocated tests for `baselineRecentTurns`,
 * `getRecentTurnsBudget`, the per-category table, and the `condense()`
 * signature extension that consumes them. Backward-compat assertions live
 * here too — a future refactor must not silently regress the pre-5.19
 * signature.
 */

import { describe, it, expect } from 'vitest';
import {
  compress,
  compressSystemPromptPreservingCore,
  compressSystemPromptToTokenLimit,
  condense,
  condenseWithSummary,
  baselineRecentTurns,
  getRecentTurnsBudget,
  evictStaleReasoningTraces,
  collectReusedToolCallIds,
  rollingDropToolResults,
} from './condenser';
import { DEFAULT_THRESHOLDS, type CategoryCondenserThreshold } from './data/condenser-thresholds';
import type { Message, TaskCategory } from './shared-types';

function makeMessages(n: number, role: 'user' | 'assistant' = 'user'): Message[] {
  const out: Message[] = [];
  for (let i = 0; i < n; i += 1) {
    out.push({ role, content: `message ${i} ${'x'.repeat(400)}` });
  }
  return out;
}

describe('baselineRecentTurns (Phase 5.19 / ADR-0134)', () => {
  it('returns the 4-turn baseline for an 8k model', () => {
    expect(baselineRecentTurns(8000)).toBe(4);
    expect(baselineRecentTurns(4000)).toBe(4);
  });

  it('returns the 8-turn baseline for a 32k model', () => {
    expect(baselineRecentTurns(32000)).toBe(8);
    expect(baselineRecentTurns(64000)).toBe(8);
  });

  it('returns the 12-turn baseline for a 128k model', () => {
    expect(baselineRecentTurns(128000)).toBe(12);
    expect(baselineRecentTurns(199999)).toBe(12);
  });

  it('returns the 16-turn baseline for a 200k (XL) model', () => {
    expect(baselineRecentTurns(200000)).toBe(16);
    expect(baselineRecentTurns(500000)).toBe(16);
  });

  it('degrades gracefully for a 0 or negative context window', () => {
    expect(baselineRecentTurns(0)).toBe(4);
    expect(baselineRecentTurns(-1)).toBe(4);
  });
});

describe('getRecentTurnsBudget (Phase 5.19 / ADR-0134)', () => {
  it('honours the simple_chat 0.5× multiplier at 200k window', () => {
    // baseline = 16, multiplier = 0.5 → 8.
    expect(getRecentTurnsBudget('simple_chat', 200000)).toBe(8);
  });

  it('respects the planning 1.0× multiplier (preserves current behaviour)', () => {
    expect(getRecentTurnsBudget('planning', 128000)).toBe(12);
    expect(getRecentTurnsBudget('planning', 32000)).toBe(8);
    expect(getRecentTurnsBudget('planning', 200000)).toBe(16);
    expect(getRecentTurnsBudget('planning', 8000)).toBe(4);
  });

  it('respects the code_generation 1.0× multiplier + 32-turn ceiling', () => {
    // 200k × 1.0 = 16, ceiling 32 → 16.
    expect(getRecentTurnsBudget('code_generation', 200000)).toBe(16);
    // 128k × 1.0 = 12, ceiling 32 → 12.
    expect(getRecentTurnsBudget('code_generation', 128000)).toBe(12);
  });

  it('applies the debugging 1.5× multiplier and 40-turn ceiling', () => {
    // 200k × 1.5 = 24, ceiling 40 → 24.
    expect(getRecentTurnsBudget('debugging', 200000)).toBe(24);
    // 128k × 1.5 = 18, ceiling 40 → 18.
    expect(getRecentTurnsBudget('debugging', 128000)).toBe(18);
  });

  it('applies the creative_writing 0.75× multiplier', () => {
    // 200k × 0.75 = 12, no ceiling.
    expect(getRecentTurnsBudget('creative_writing', 200000)).toBe(12);
  });

  it('applies the research 1.3× multiplier', () => {
    // 200k × 1.3 ≈ 21.
    expect(getRecentTurnsBudget('research', 200000)).toBe(21);
  });

  it('clips the simple_chat 0.5× multiplier to the 4-turn 8k floor', () => {
    // 8k × 0.5 = 2 → floored to the 4-turn baseline (no keepRecentFloor set on simple_chat).
    // The function does NOT apply a hard 4-turn floor — it honours what
    // the table says. simple_chat has no explicit floor, so the user gets
    // 2 turns on a 4k model.
    expect(getRecentTurnsBudget('simple_chat', 4000)).toBe(2);
  });

  it('lets per-category overrides win on conflict', () => {
    const override: CategoryCondenserThreshold = {
      keepRecentMultiplier: 2.0,
      keepRecentFloor: 8,
      keepRecentCeiling: 50,
      summaryBudgetMultiplier: 1.0,
    };
    // 128k baseline is 12; 12 × 2.0 = 24, floor 8 / ceiling 50 don't clip.
    expect(getRecentTurnsBudget('code_generation', 128000, { code_generation: override })).toBe(24);
    // Override applies on top of the table for other categories too —
    // an explicit override for `simple_chat` widens it instead of halving.
    const wideningOverride: CategoryCondenserThreshold = {
      keepRecentMultiplier: 1.0,
      summaryBudgetMultiplier: 1.0,
    };
    expect(getRecentTurnsBudget('simple_chat', 200000, { simple_chat: wideningOverride })).toBe(16);
  });

  it('returns every category × window combination as a positive integer', () => {
    const categories: TaskCategory[] = Object.keys(DEFAULT_THRESHOLDS) as TaskCategory[];
    const windows = [4000, 8000, 32000, 128000, 200000];
    for (const c of categories) {
      for (const w of windows) {
        const n = getRecentTurnsBudget(c, w);
        expect(Number.isInteger(n)).toBe(true);
        expect(n).toBeGreaterThanOrEqual(1);
      }
    }
  });
});

describe('condense() signature extension (Phase 5.19 / ADR-0134)', () => {
  it('preserves the pre-5.19 behaviour when neither category nor keepRecent is set', () => {
    const messages = makeMessages(20);
    const result = condense(messages);
    expect(result.summarisedCount).toBe(20 - 6);
    expect(result.messages.length).toBe(1 + 6);
  });

  it('lets explicit keepRecent win over category-derived budget', () => {
    const messages = makeMessages(20);
    // simple_chat at 200k would default to 8 recent turns, but the
    // explicit keepRecent: 4 takes precedence.
    const result = condense(messages, {
      keepRecent: 4,
      category: 'simple_chat',
      contextWindow: 200000,
    });
    expect(result.summarisedCount).toBe(20 - 4);
    expect(result.messages.length).toBe(1 + 4);
  });

  it('uses the per-category derived budget when only category + contextWindow are set', () => {
    const messages = makeMessages(40);
    // planning at 200k → baseline 16, multiplier 1.0 → 16 recent turns.
    const result = condense(messages, {
      category: 'planning',
      contextWindow: 200000,
    });
    expect(result.summarisedCount).toBe(40 - 16);
    expect(result.messages.length).toBe(1 + 16);
  });

  it('narrows recent turns for simple_chat at 200k (per-category multiplier)', () => {
    const messages = makeMessages(40);
    // simple_chat at 200k → baseline 16, multiplier 0.5 → 8 recent turns.
    const result = condense(messages, {
      category: 'simple_chat',
      contextWindow: 200000,
    });
    expect(result.summarisedCount).toBe(40 - 8);
    expect(result.messages.length).toBe(1 + 8);
  });

  it('widens recent turns for debugging at 200k (per-category multiplier)', () => {
    const messages = makeMessages(40);
    // debugging at 200k → baseline 16, multiplier 1.5 → 24 recent turns.
    const result = condense(messages, {
      category: 'debugging',
      contextWindow: 200000,
    });
    expect(result.summarisedCount).toBe(40 - 24);
    expect(result.messages.length).toBe(1 + 24);
  });

  it('falls through to the 6-turn default when category is set without contextWindow', () => {
    // Defensive: a caller might pass category but forget contextWindow —
    // we keep the pre-5.19 6-turn default to avoid a surprise.
    const messages = makeMessages(20);
    const result = condense(messages, { category: 'simple_chat' });
    expect(result.summarisedCount).toBe(20 - 6);
  });

  it('honours per-category overrides threaded through categoryOverrides', () => {
    const messages = makeMessages(40);
    const override: CategoryCondenserThreshold = {
      keepRecentMultiplier: 2.0,
      summaryBudgetMultiplier: 1.0,
    };
    // code_generation 200k × 2.0 = 32, ceiling 32 → 32 recent turns.
    const result = condense(messages, {
      category: 'code_generation',
      contextWindow: 200000,
      categoryOverrides: { code_generation: override },
    });
    expect(result.summarisedCount).toBe(40 - 32);
    expect(result.messages.length).toBe(1 + 32);
  });

  it('still preserves system messages at the front in the per-category path', () => {
    const sys: Message = { role: 'system', content: 'be helpful' };
    const messages: Message[] = [sys, ...makeMessages(20)];
    const result = condense(messages, {
      category: 'debugging',
      contextWindow: 200000,
    });
    expect(result.messages[0]).toEqual(sys);
  });

  it('keeps an assistant tool call paired when condensation would split its result', () => {
    const callId = 'call_function_zptlyqfixj4v_1';
    const messages: Message[] = [
      { role: 'user', content: 'Open the project.' },
      { role: 'user', content: 'Inspect the existing app.' },
      {
        role: 'assistant',
        content: 'I will inspect the app structure first.',
        toolCalls: [{ id: callId, name: 'read', input: { path: '.' } }],
      },
      { role: 'tool', toolCallId: callId, content: 'src/\npackage.json' },
      { role: 'user', content: 'Continue with the implementation.' },
    ];

    const result = condense(messages, { keepRecent: 2 });

    expect(result.messages).toEqual([
      expect.objectContaining({
        role: 'assistant',
        content: expect.stringContaining('[Conversation summary]'),
      }),
      expect.objectContaining({
        role: 'assistant',
        toolCalls: expect.arrayContaining([expect.objectContaining({ id: callId })]),
      }),
      expect.objectContaining({ role: 'tool', toolCallId: callId }),
      expect.objectContaining({ role: 'user', content: 'Continue with the implementation.' }),
    ]);
  });
});

describe('DEFAULT_THRESHOLDS (Phase 5.19 / ADR-0134) — table integrity', () => {
  it('covers every routing category exactly once', () => {
    const expected: TaskCategory[] = [
      'debugging',
      'code_generation',
      'code_review',
      'planning',
      'architecture_decision',
      'data_analysis',
      'creative_writing',
      'research',
      'simple_chat',
      'inline_completion',
    ];
    const actual = Object.keys(DEFAULT_THRESHOLDS).sort();
    expect(actual).toEqual([...expected].sort());
  });

  it('every row carries a positive multiplier and summary multiplier', () => {
    for (const row of Object.values(DEFAULT_THRESHOLDS)) {
      expect(row.keepRecentMultiplier).toBeGreaterThan(0);
      expect(row.summaryBudgetMultiplier).toBeGreaterThan(0);
    }
  });

  it('planning is unchanged (multiplier 1.0, no floor / ceiling)', () => {
    const planning = DEFAULT_THRESHOLDS.planning;
    expect(planning.keepRecentMultiplier).toBe(1.0);
    expect(planning.summaryBudgetMultiplier).toBe(1.0);
    expect(planning.keepRecentFloor).toBeUndefined();
    expect(planning.keepRecentCeiling).toBeUndefined();
  });

  it('code_generation keeps 1.0× + ceiling 32 (preserves current behaviour, widens the ceiling)', () => {
    const cg = DEFAULT_THRESHOLDS.code_generation;
    expect(cg.keepRecentMultiplier).toBe(1.0);
    expect(cg.summaryBudgetMultiplier).toBe(1.0);
    expect(cg.keepRecentCeiling).toBe(32);
  });

  it('per-category ceiling ≥ corresponding window baseline for the 200k band', () => {
    // At 200k, the baseline is 16; every category that has a ceiling
    // should be at least that wide (the ceiling is the upper bound, not
    // a narrowing). code_review: 24, debugging: 40, code_generation: 32,
    // data_analysis: 28, research: 32, architecture_decision: 36.
    expect(DEFAULT_THRESHOLDS.code_review.keepRecentCeiling).toBeGreaterThanOrEqual(16);
    expect(DEFAULT_THRESHOLDS.debugging.keepRecentCeiling).toBeGreaterThanOrEqual(16);
    expect(DEFAULT_THRESHOLDS.data_analysis.keepRecentCeiling).toBeGreaterThanOrEqual(16);
    expect(DEFAULT_THRESHOLDS.research.keepRecentCeiling).toBeGreaterThanOrEqual(16);
    expect(DEFAULT_THRESHOLDS.architecture_decision.keepRecentCeiling).toBeGreaterThanOrEqual(16);
  });
});

// Prompt/tool audit (P-01): Forge used to trim a long system prompt by keeping
// its first 60 lines. That was safe only while nothing load-bearing lived past
// line 60 — and the composer's prepend-ordered assembly put the agent's
// identity, tool inventory and behavioural contracts at roughly line 50, so on
// a mid-context model the trim kept the framing and deleted the contract while
// 40+ tool schemas still went on the wire.
describe('compressSystemPromptPreservingCore', () => {
  const core = [
    'You are Miton, a local-first AI agent running inside the user’s own desktop app.',
    'First-party tools available this turn: `read`, `write`, `bash`.',
    'Be a proactive agent, not just a chat assistant:',
    '- Read or search the relevant code before answering questions about it.',
    '- After editing code, verify the change.',
  ].join('\n');
  const tail = Array.from({ length: 400 }, (_, i) => `tail line ${i}`).join('\n');
  const prompt = `${core}\n\n${tail}`;

  it('keeps the whole core when the prompt fits the budget', () => {
    const result = compressSystemPromptPreservingCore(prompt, core, 100_000);
    expect(result.system).toBe(prompt);
    expect(result.removedLines).toBe(0);
  });

  it('trims the tail and never the core', () => {
    const result = compressSystemPromptPreservingCore(prompt, core, 200);
    expect(result.system.startsWith(core)).toBe(true);
    expect(result.removedLines).toBeGreaterThan(0);
    expect(result.system.length).toBeLessThan(prompt.length);
  });

  it('returns the core whole rather than a truncated contract when the core alone exceeds the budget', () => {
    // A prompt over budget is a routing problem. Shipping half a contract is
    // worse than shipping a large one: the model would be told it is an agent
    // and then have its tool inventory cut off mid-sentence.
    const result = compressSystemPromptPreservingCore(prompt, core, 5);
    expect(result.system).toBe(core);
  });

  it('keeps the contract where the tail-first trim would have destroyed it', () => {
    // The direct comparison the audit turns on. Given a budget that cannot fit
    // the whole prompt, the old tail-first trim cuts wherever the budget runs
    // out — which, on a prompt whose contract is not first, is the contract.
    // Here the core is deliberately placed after a block of framing to
    // reproduce the pre-fix ordering.
    const framed = `${tail}\n\n${core}`;
    const naive = compressSystemPromptToTokenLimit(framed, 200);
    expect(naive.system).not.toContain('First-party tools available this turn:');

    // The preserving variant is given the same budget, with the core declared.
    // It cannot honour the `startsWith` fast path here — the point is that the
    // composer now guarantees the core IS first, so the pair of changes closes
    // the gap that either one alone would leave open.
    const preserving = compressSystemPromptPreservingCore(`${core}\n\n${tail}`, core, 200);
    expect(preserving.system).toContain('First-party tools available this turn:');
    expect(preserving.system).toContain('Be a proactive agent');
  });

  it('falls back to plain trimming when no core is declared', () => {
    const result = compressSystemPromptPreservingCore(prompt, '', 200);
    expect(result.removedLines).toBeGreaterThan(0);
  });

  it('falls back when the prompt no longer starts with the declared core', () => {
    const rebuilt = `PREPENDED\n\n${prompt}`;
    const result = compressSystemPromptPreservingCore(rebuilt, core, 200);
    // No boundary to trust, so it trims by budget rather than guessing.
    expect(result.removedLines).toBeGreaterThan(0);
  });

  // The window bands that select each trimming branch in `compress()`:
  // <32k is aggressive (every local model), 32k–200k is the line-capped band
  // (most mid-tier hosted models), >=200k is relaxed.
  for (const contextWindow of [8_000, 32_000, 128_000, 200_000]) {
    it(`keeps identity and tool inventory intact at a ${contextWindow / 1000}k context window`, () => {
      const result = compress({
        messages: [{ role: 'user', content: 'x'.repeat(20_000) }],
        system: prompt,
        systemCore: core,
        maxTokens: Math.floor(contextWindow * 0.7),
        routeDecision: {
          candidate: { profile: { contextWindow } },
        } as unknown as Parameters<typeof compress>[0]['routeDecision'],
      });
      expect(result.system).toBeDefined();
      expect(result.system).toContain('You are Miton');
      expect(result.system).toContain('First-party tools available this turn:');
      expect(result.system).toContain('Be a proactive agent');
    });
  }
});

describe('Phase 2 (B3 + B4 + B5) — role-aware eviction, observed reuse, and rolling tool-result drop', () => {
  it('evicts stale reasoning traces on older assistant turns while keeping recent ones (B4)', () => {
    const messages: Message[] = [
      { role: 'user', content: 'q1' },
      { role: 'assistant', content: 'a1', thinking: 'old trace '.repeat(60) },
      { role: 'user', content: 'q2' },
      { role: 'assistant', content: 'a2', thinking: 'recent trace 1' },
      { role: 'user', content: 'q3' },
      { role: 'assistant', content: 'a3', thinking: 'recent trace 2' },
    ];
    const res = evictStaleReasoningTraces(messages, 2);
    expect(res.evictedCount).toBe(1);
    expect(res.removedTokens).toBeGreaterThan(0);
    expect(res.messages[1]?.thinking).toBeUndefined();
    expect(res.messages[3]?.thinking).toBe('recent trace 1');
    expect(res.messages[5]?.thinking).toBe('recent trace 2');
  });

  it('drops unreferenced stale tool results before reused ones and emits receipt stubs (B3 + B5)', () => {
    const messages: Message[] = [
      { role: 'user', content: 'Inspect files' },
      {
        role: 'assistant',
        content: 'Reading legacy and core',
        toolCalls: [
          { id: 'call-unused', name: 'read', input: { path: 'src/unused.ts' } },
          { id: 'call-reused', name: 'read', input: { path: 'src/reused.ts' } },
        ],
      },
      {
        role: 'tool',
        toolCallId: 'call-unused',
        content: 'unused payload '.repeat(40),
      },
      {
        role: 'tool',
        toolCallId: 'call-reused',
        content: 'reused payload '.repeat(40),
      },
      {
        role: 'assistant',
        content: 'Checking recent',
        toolCalls: [
          { id: 'call-recent-1', name: 'grep', input: { path: 'src/reused.ts' } },
          { id: 'call-recent-2', name: 'git_status', input: {} },
        ],
      },
      {
        role: 'tool',
        toolCallId: 'call-recent-1',
        content: 'recent output 1 '.repeat(30),
      },
      {
        role: 'tool',
        toolCallId: 'call-recent-2',
        content: 'recent output 2 '.repeat(30),
      },
      {
        role: 'user',
        content: 'Refactor src/reused.ts now.',
      },
    ];

    const reused = collectReusedToolCallIds(messages);
    expect(reused.has('call-reused')).toBe(true);
    expect(reused.has('call-unused')).toBe(false);

    const dropped = rollingDropToolResults(messages, { keepRecent: 2, maxDropCount: 1 });
    expect(dropped.droppedCount).toBe(1);
    expect(dropped.preservedReusedCount).toBe(1);
    expect(dropped.messages[2]?.content).toContain('[tool output dropped from active context');
    expect(dropped.messages[2]?.content).toContain('receipt call-unused');
    expect(dropped.messages[3]?.content).toContain('reused payload');
  });

  it('condenseWithSummary preserves settled decisions, durable IDs and unresolved work', () => {
    const messages: Message[] = [
      { role: 'system', content: 'System rules' },
      { role: 'user', content: 'Decision: keep ADR-0356 boundary.' },
      { role: 'assistant', content: 'Recorded ADR-0356.' },
      { role: 'user', content: 'Pending: verify cache key on run-99.' },
      { role: 'assistant', content: 'Will verify run-99.' },
      { role: 'user', content: 'Recent question 1' },
      { role: 'assistant', content: 'Recent answer 1' },
      { role: 'user', content: 'Recent question 2' },
      { role: 'assistant', content: 'Recent answer 2' },
    ];
    const result = condenseWithSummary(messages, undefined, { keepRecent: 4 });
    expect(result.summarisedCount).toBe(4);
    expect(result.messages[0]?.content).toBe('System rules');
    expect(result.messages[1]?.content).toContain('ADR-0356');
    expect(result.messages[1]?.content).toContain('run-99');
  });
});
