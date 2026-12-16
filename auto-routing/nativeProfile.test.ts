import { describe, it, expect } from 'vitest';
import {
  getNativeProfile,
  defaultNativeForProvider,
  nativeRoutingBias,
  editDialectForModel,
  resolveEditDialect,
} from './nativeProfile';
import type { SeedModelEntry } from './shared-types';

const baseSeed = {
  provider: 'anthropic',
  model: 'example/model-1',
  displayName: 'Sonnet',
  providerType: 'anthropic' as const,
  releaseDate: '2025-01-01',
  contextWindow: 200000,
  maxOutput: 16000,
  capabilities: {
    contextWindow: 200000,
    maxOutput: 16000,
    supportsTools: true,
    supportsThinking: true,
    supportsImages: true,
    supportsJsonMode: true,
    supportsPromptCache: true,
  },
  cost: {
    costPerMillionInput: 3,
    costPerMillionOutput: 15,
    costPerMillionCacheRead: 0.3,
    costPerMillionCacheWrite: 3.75,
  },
  strengths: ['code' as const],
  summary: 'Test model summary under one forty chars.',
};

describe('nativeProfile', () => {
  it('returns provider defaults when native is absent', () => {
    const profile = getNativeProfile(baseSeed);
    expect(profile.toolDialect).toBe('anthropic_tool_use');
    expect(profile.cacheBreakpointPolicy).toBe('system_and_tools');
  });

  it('prefers seed native over defaults', () => {
    const entry: SeedModelEntry = {
      ...baseSeed,
      native: {
        toolDialect: 'openai_function',
        thinkingMode: 'none',
      },
    };
    expect(getNativeProfile(entry).toolDialect).toBe('openai_function');
  });

  it('caps routing bias at 0.10', () => {
    const native = defaultNativeForProvider('anthropic');
    const bias = nativeRoutingBias({
      native,
      needsTools: true,
      needsThinking: true,
    });
    expect(bias).toBeLessThanOrEqual(0.1);
    expect(bias).toBeGreaterThan(0);
  });

  describe('edit dialect', () => {
    it('flags the example/model-2 / Codex family as apply-patch', () => {
      expect(editDialectForModel('example/model-3')).toBe('apply-patch');
      expect(editDialectForModel('openai/example/model-4')).toBe('apply-patch');
      expect(editDialectForModel('codex-mini-latest')).toBe('apply-patch');
      expect(editDialectForModel('o3')).toBe('apply-patch');
    });

    it('leaves every other family undefined (heuristic miss → replace)', () => {
      expect(editDialectForModel('other-model-a')).toBeUndefined();
      expect(editDialectForModel('other-model-b')).toBeUndefined();
      expect(editDialectForModel('qwen3:32b')).toBeUndefined();
      expect(editDialectForModel('other-model-c')).toBeUndefined();
    });

    it('resolves seed override → heuristic → replace, in that order', () => {
      expect(resolveEditDialect({ modelId: 'example/model-3' })).toBe('apply-patch');
      expect(resolveEditDialect({ modelId: 'other-model-a' })).toBe('replace');
      expect(
        resolveEditDialect({
          modelId: 'example/model-3',
          native: { editDialect: 'replace' },
        }),
      ).toBe('replace');
      expect(
        resolveEditDialect({
          modelId: 'example/model-1',
          native: { editDialect: 'whole-file' },
        }),
      ).toBe('whole-file');
    });
  });
});
