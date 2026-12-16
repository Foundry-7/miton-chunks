import { describe, it, expect } from 'vitest';
import {
  categoriseContext,
  applyDrop,
  shouldSuggestDrop,
  formatBreakdown,
  CONTEXT_CATEGORIES,
  type ApertureInput,
} from './aperture';
import { composeStableStaticContext, composeVolatileStaticContext } from './static-context';

const STABLE_CTX = composeStableStaticContext({
  sessionId: 'sess-test-1',
  projectRoot: '/tmp/project',
  activeSurface: 'chat',
});

const VOLATILE_CTX = composeVolatileStaticContext({
  sessionId: 'sess-test-1',
  projectRoot: '/tmp/project',
  activeSurface: 'chat',
  healthScore: 90,
  healthTier: 'healthy',
});

const BASE_SYSTEM = 'You are a helpful coding assistant. Follow the user instructions carefully.';

function makeInput(overrides: Partial<ApertureInput> = {}): ApertureInput {
  return {
    system: BASE_SYSTEM,
    messages: [
      { role: 'user', content: 'Read the file at src/index.ts' },
      { role: 'assistant', content: 'I will read that file for you.' },
      { role: 'tool', content: 'const x = 1;\nconst y = 2;\nexport default x + y;' },
      {
        role: 'assistant',
        content: 'The file contains a simple module exporting the sum of x and y.',
      },
      { role: 'user', content: 'Now add a test for it' },
    ],
    toolCount: 12,
    contextWindow: 200000,
    ...overrides,
  };
}

describe('categoriseContext', () => {
  it('produces seven segments covering all categories', () => {
    const breakdown = categoriseContext(makeInput());
    expect(breakdown.segments).toHaveLength(7);
    const cats = breakdown.segments.map((s) => s.category);
    expect(cats).toEqual([...CONTEXT_CATEGORIES]);
  });

  it('measures system tokens from the base system prompt', () => {
    const breakdown = categoriseContext(makeInput());
    const system = breakdown.segments.find((s) => s.category === 'system');
    expect(system).toBeDefined();
    expect(system!.tokens).toBeGreaterThan(0);
    expect(system!.droppable).toBe(false);
  });

  it('measures gnosis tokens from separate static context parts', () => {
    const breakdown = categoriseContext(
      makeInput({ stableStaticContext: STABLE_CTX, volatileStaticContext: VOLATILE_CTX }),
    );
    const gnosis = breakdown.segments.find((s) => s.category === 'gnosis');
    expect(gnosis).toBeDefined();
    expect(gnosis!.tokens).toBeGreaterThan(0);
    expect(gnosis!.droppable).toBe(true);
  });

  it('extracts gnosis from a combined system prompt using markers', () => {
    const combined = `${STABLE_CTX}\n\n---\n\n${BASE_SYSTEM}`;
    const breakdown = categoriseContext(makeInput({ system: combined }));
    const gnosis = breakdown.segments.find((s) => s.category === 'gnosis');
    const system = breakdown.segments.find((s) => s.category === 'system');
    expect(gnosis!.tokens).toBeGreaterThan(0);
    expect(system!.tokens).toBeGreaterThan(0);
  });

  it('measures tool definition tokens from toolCount', () => {
    const breakdown = categoriseContext(makeInput({ toolCount: 20 }));
    const tools = breakdown.segments.find((s) => s.category === 'tools');
    expect(tools!.tokens).toBe(20 * 90);
    expect(tools!.droppable).toBe(true);
  });

  it('measures history tokens from user and assistant messages', () => {
    const breakdown = categoriseContext(makeInput());
    const history = breakdown.segments.find((s) => s.category === 'history');
    expect(history!.tokens).toBeGreaterThan(0);
    expect(history!.messageCount).toBe(4);
    expect(history!.droppable).toBe(true);
  });

  it('measures tool result tokens from tool messages', () => {
    const breakdown = categoriseContext(makeInput());
    const toolResults = breakdown.segments.find((s) => s.category === 'toolResults');
    expect(toolResults!.tokens).toBeGreaterThan(0);
    expect(toolResults!.messageCount).toBe(1);
    expect(toolResults!.droppable).toBe(true);
  });

  it('reports zero tokens for arts and daemons (untagged)', () => {
    const breakdown = categoriseContext(makeInput());
    const arts = breakdown.segments.find((s) => s.category === 'arts');
    const daemons = breakdown.segments.find((s) => s.category === 'daemons');
    expect(arts!.tokens).toBe(0);
    expect(daemons!.tokens).toBe(0);
    expect(arts!.droppable).toBe(false);
    expect(daemons!.droppable).toBe(false);
  });

  it('computes totalTokens as the sum of all segments', () => {
    const breakdown = categoriseContext(makeInput());
    const sum = breakdown.segments.reduce((acc, s) => acc + s.tokens, 0);
    expect(breakdown.totalTokens).toBe(sum);
  });

  it('computes utilisation as totalTokens / contextWindow', () => {
    const breakdown = categoriseContext(makeInput({ contextWindow: 100000 }));
    expect(breakdown.utilisation).toBeCloseTo(breakdown.totalTokens / 100000, 5);
  });

  it('classifies pressure as calm for low utilisation', () => {
    const breakdown = categoriseContext(makeInput({ contextWindow: 200000 }));
    expect(breakdown.pressure).toBe('calm');
  });

  it('classifies pressure as critical when tokens exceed the window', () => {
    const hugeMessages = Array.from({ length: 50 }, () => ({
      role: 'user' as const,
      content: 'x'.repeat(4000),
    }));
    const breakdown = categoriseContext(makeInput({ messages: hugeMessages, contextWindow: 1000 }));
    expect(breakdown.pressure).toBe('critical');
  });

  it('handles empty input gracefully', () => {
    const breakdown = categoriseContext({
      messages: [],
      toolCount: 0,
      contextWindow: 200000,
    });
    expect(breakdown.totalTokens).toBe(0);
    expect(breakdown.utilisation).toBe(0);
    expect(breakdown.pressure).toBe('calm');
  });
});

describe('applyDrop', () => {
  it('drops gnosis from a combined system prompt', () => {
    const combined = `${STABLE_CTX}\n\n---\n\n${BASE_SYSTEM}`;
    const input = makeInput({ system: combined });
    const result = applyDrop(input, ['gnosis']);
    expect(result.system).toBeDefined();
    expect(result.system).not.toContain('STATIC CONTEXT');
    expect(result.system).toContain('helpful coding assistant');
    expect(result.removedTokens).toBeGreaterThan(0);
    expect(result.droppedCategories).toContain('gnosis');
  });

  it('drops gnosis when parts are provided separately', () => {
    const input = makeInput({
      stableStaticContext: STABLE_CTX,
      volatileStaticContext: VOLATILE_CTX,
    });
    const result = applyDrop(input, ['gnosis']);
    expect(result.droppedCategories).toContain('gnosis');
    expect(result.removedTokens).toBeGreaterThan(0);
  });

  it('drops tools by zeroing toolCount', () => {
    const input = makeInput({ toolCount: 15 });
    const result = applyDrop(input, ['tools']);
    expect(result.toolCount).toBe(0);
    expect(result.removedTokens).toBe(15 * 90);
    expect(result.droppedCategories).toContain('tools');
  });

  it('drops history by removing user and assistant messages', () => {
    const input = makeInput();
    const result = applyDrop(input, ['history']);
    const userOrAssistant = result.messages.filter(
      (m) => m.role === 'user' || m.role === 'assistant',
    );
    expect(userOrAssistant).toHaveLength(0);
    const toolMsgs = result.messages.filter((m) => m.role === 'tool');
    expect(toolMsgs).toHaveLength(1);
    expect(result.droppedCategories).toContain('history');
    expect(result.removedTokens).toBeGreaterThan(0);
  });

  it('drops toolResults by removing tool messages', () => {
    const input = makeInput();
    const result = applyDrop(input, ['toolResults']);
    const toolMsgs = result.messages.filter((m) => m.role === 'tool');
    expect(toolMsgs).toHaveLength(0);
    const userMsgs = result.messages.filter((m) => m.role === 'user');
    expect(userMsgs).toHaveLength(2);
    expect(result.droppedCategories).toContain('toolResults');
    expect(result.removedTokens).toBeGreaterThan(0);
  });

  it('drops multiple categories at once', () => {
    const input = makeInput({ toolCount: 10 });
    const result = applyDrop(input, ['tools', 'toolResults']);
    expect(result.toolCount).toBe(0);
    expect(result.messages.filter((m) => m.role === 'tool')).toHaveLength(0);
    expect(result.droppedCategories).toEqual(['tools', 'toolResults']);
    expect(result.removedTokens).toBeGreaterThan(0);
  });

  it('reports an explicit system drop and ignores unmodelled categories', () => {
    const input = makeInput();
    const result = applyDrop(input, ['system', 'arts', 'daemons']);
    // `system` is never *suggested* (not in DROPPABLE_CATEGORIES) but it is
    // applied on explicit request, so it must be reported rather than removed
    // silently. `arts` / `daemons` carry no tokens yet and are no-ops.
    expect(result.droppedCategories).toEqual(['system']);
    expect(result.system).toBeUndefined();
  });

  it('returns survivor messages by reference so provider fields are preserved', () => {
    const toolCall = { id: 'call-1', name: 'read_file', input: { path: 'a.ts' } };
    const input = {
      ...makeInput(),
      messages: [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'working', toolCalls: [toolCall] },
        { role: 'tool', content: 'file body', toolCallId: 'call-1' },
      ],
    };

    const result = applyDrop(input, ['toolResults']);

    expect(result.messages).toHaveLength(2);
    expect(result.messages[0]).toBe(input.messages[0]);
    // Pairing invariant: dropping tool results also clears assistant.toolCalls.
    expect(result.messages[1]?.toolCalls).toBeUndefined();
    expect(result.messages[1]?.content).toBe('working');
  });

  it('preserves messages when dropping only gnosis', () => {
    const input = makeInput({ stableStaticContext: STABLE_CTX });
    const result = applyDrop(input, ['gnosis']);
    expect(result.messages).toHaveLength(input.messages.length);
  });

  it('returns zero removedTokens for a no-op drop', () => {
    const input = makeInput();
    const result = applyDrop(input, ['arts']);
    expect(result.removedTokens).toBe(0);
    expect(result.droppedCategories).toEqual([]);
  });
});

describe('shouldSuggestDrop', () => {
  it('returns empty for calm pressure', () => {
    const breakdown = categoriseContext(makeInput({ contextWindow: 200000 }));
    expect(shouldSuggestDrop(breakdown)).toEqual([]);
  });

  it('returns suggestions sorted by savings for hard pressure', () => {
    const bigHistory = Array.from({ length: 30 }, () => ({
      role: 'user' as const,
      content: 'x'.repeat(2000),
    }));
    const input = makeInput({
      messages: [...bigHistory, { role: 'tool', content: 'y'.repeat(5000) }],
      contextWindow: 8000,
      toolCount: 5,
    });
    const breakdown = categoriseContext(input);
    expect(breakdown.pressure === 'hard' || breakdown.pressure === 'critical').toBe(true);
    const suggestions = shouldSuggestDrop(breakdown);
    expect(suggestions.length).toBeGreaterThan(0);
    for (let i = 1; i < suggestions.length; i++) {
      expect(suggestions[i - 1].estimatedSavings).toBeGreaterThanOrEqual(
        suggestions[i].estimatedSavings,
      );
    }
    for (const s of suggestions) {
      expect(['gnosis', 'tools', 'history', 'toolResults']).toContain(s.category);
    }
  });

  it('does not suggest non-droppable categories', () => {
    const bigSystem = 'z'.repeat(50000);
    const input = makeInput({ system: bigSystem, contextWindow: 8000, messages: [] });
    const breakdown = categoriseContext(input);
    const suggestions = shouldSuggestDrop(breakdown);
    const cats = suggestions.map((s) => s.category);
    expect(cats).not.toContain('system');
    expect(cats).not.toContain('arts');
    expect(cats).not.toContain('daemons');
  });
});

describe('formatBreakdown', () => {
  it('produces a human-readable summary', () => {
    const breakdown = categoriseContext(makeInput());
    const text = formatBreakdown(breakdown);
    expect(text).toContain('Context:');
    expect(text).toContain('tokens');
    expect(text).toContain('calm');
    expect(text).toContain('system:');
    expect(text).toContain('history:');
  });

  it('includes drop suggestions under hard pressure', () => {
    const bigHistory = Array.from({ length: 40 }, () => ({
      role: 'user' as const,
      content: 'x'.repeat(2000),
    }));
    const breakdown = categoriseContext(makeInput({ messages: bigHistory, contextWindow: 8000 }));
    const text = formatBreakdown(breakdown);
    expect(text).toContain('Suggested drops:');
  });

  it('omits zero-token categories from the listing', () => {
    const breakdown = categoriseContext(makeInput());
    const text = formatBreakdown(breakdown);
    expect(text).not.toContain('arts:');
    expect(text).not.toContain('daemons:');
  });
});
