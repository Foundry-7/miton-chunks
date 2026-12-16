import { describe, expect, it } from 'vitest';
import type { LLMProvider } from './shared-types';
import {
  estimateCompletionCost,
  estimateUsageCost,
  formatCliNextEst,
  formatCliSessionCost,
} from './usageCost';

function provider(
  id: string,
  modelId = 'test-model',
  extras: Record<string, unknown> = {},
): LLMProvider {
  return {
    info: {
      id,
      name: id,
      providerType: id === 'ollama' ? 'ollama' : 'openai',
      requiresCredentials: id !== 'ollama',
      models: [
        {
          id: modelId,
          displayName: modelId,
          contextWindow: 128_000,
          maxOutput: 4_096,
          supportsTools: true,
          supportsImages: false,
          supportsThinking: false,
          supportsPromptCache: false,
          supportsJsonMode: true,
          ...extras,
        },
      ],
    },
    async *stream() {
      return;
    },
  };
}

describe('usage cost estimates', () => {
  it('uses the shared catalogue price for a known model', () => {
    const estimate = estimateUsageCost(provider('openai', 'model-a'), 'model-a', {
      inputTokens: 1_000,
      outputTokens: 500,
    });
    expect(estimate.source).toBe('catalogue');
    expect(estimate.costUsd).toBeGreaterThan(0);
  });

  it('uses the Example Provider DeepSeek Flash rate and cache price', () => {
    // The 25 October catalogue refresh retired `example/model-35`;
    // `example/model-55` carries the same 0.15 / 0.6 / 0.003 rates.
    const estimate = estimateUsageCost(
      provider('opencode-go', 'model-a'),
      'model-a',
      {
        inputTokens: 100_000,
        outputTokens: 100_000,
        cacheReadTokens: 1_000_000,
      },
    );

    expect(estimate.source).toBe('catalogue');
    expect(estimate.inputCostUsd).toBeCloseTo(0.015, 8);
    expect(estimate.outputCostUsd).toBeCloseTo(0.06, 8);
    expect(estimate.cacheReadCostUsd).toBeCloseTo(0.003, 8);
    expect(estimate.costUsd).toBeCloseTo(0.078, 8);
    expect(estimate.rateSource).toBe('provider-catalogue');
  });

  it('halves effective rates for a model marked 2x usage', () => {
    const estimate = estimateUsageCost(
      provider('opencode-go', 'example/model-56', {
        displayName: 'GPT 5.6 Luna (2x usage)',
        rateCard: {
          currency: 'USD',
          inputPerMillion: 0.2,
          outputPerMillion: 1.2,
          cacheReadPerMillion: 0.02,
          cacheWritePerMillion: 0.25,
          source: 'official',
        },
      }),
      'example/model-56',
      {
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
        cacheReadTokens: 1_000_000,
        cacheWriteTokens: 1_000_000,
      },
    );

    expect(estimate.billingClass).toBe('payg');
    expect(estimate.inputCostUsd).toBeCloseTo(0.1, 8);
    expect(estimate.outputCostUsd).toBeCloseTo(0.6, 8);
    expect(estimate.cacheReadCostUsd).toBeCloseTo(0.01, 8);
    expect(estimate.cacheWriteCostUsd).toBeCloseTo(0.125, 8);
    expect(estimate.costUsd).toBeCloseTo(0.835, 8);
  });

  it('labels a zero-rate Zen model as a free tier rather than payg', () => {
    const estimate = estimateUsageCost(
      provider('opencode-zen', 'model-a'),
      'model-a',
      {
        inputTokens: 1_000,
        outputTokens: 500,
      },
    );
    expect(estimate.costUsd).toBe(0);
    expect(estimate.billingClass).toBe('free-tier');
  });

  it('uses user-supplied pricing for a custom model', () => {
    const estimate = estimateUsageCost(
      provider('custom', 'model', {
        costPerMillionInput: 2,
        costPerMillionOutput: 4,
      }),
      'model',
      { inputTokens: 1_000_000, outputTokens: 500_000 },
    );
    expect(estimate).toMatchObject({ source: 'custom', costUsd: 4 });
  });

  it('does not guess a cache rate for a custom model', () => {
    const estimate = estimateUsageCost(
      provider('custom', 'model', {
        costPerMillionInput: 2,
        costPerMillionOutput: 4,
      }),
      'model',
      { inputTokens: 1_000, outputTokens: 500, cacheReadTokens: 2_000 },
    );
    expect(estimate.costUsd).toBeNull();
    expect(estimate.cacheReadCostUsd).toBeNull();
  });

  it('uses the structured cache breakdown for mixed input pricing', () => {
    const estimate = estimateUsageCost(
      provider('custom', 'model', {
        costPerMillionInput: 2,
        costPerMillionOutput: 4,
        costPerMillionCacheRead: 0.5,
        costPerMillionCacheWrite: 1,
      }),
      'model',
      {
        inputTokens: 100,
        outputTokens: 1_000_000,
        cache: {
          totalPromptTokens: 1_100,
          cacheMissTokens: 100,
          cacheHitTokens: 900,
          cacheWriteTokens: 100,
          accountingSource: 'provider-reported',
        },
      },
    );
    expect(estimate.inputCostUsd).toBeCloseTo((100 * 2 + 900 * 0.5 + 100 * 1) / 1_000_000);
    expect(estimate.costUsd).toBeCloseTo(4.00075, 8);
  });

  it('reports local usage as zero and unknown BYO usage as unknown', () => {
    expect(
      estimateUsageCost(provider('ollama'), 'test-model', { inputTokens: 1, outputTokens: 1 })
        .costUsd,
    ).toBe(0);
    expect(
      estimateUsageCost(provider('custom'), 'test-model', { inputTokens: 1, outputTokens: 1 })
        .costUsd,
    ).toBeNull();
  });

  it('provides a bounded estimate before the next completion', () => {
    const estimate = estimateCompletionCost(
      provider('openai', 'model-a'),
      'model-a',
      'Build a small app',
      2_000,
    );
    expect(estimate.inputTokens).toBeGreaterThan(2_000);
    expect(estimate.outputTokens).toBeGreaterThan(0);
    expect(estimate.costUsd).not.toBeNull();
  });

  it('labels MiniMax Coding Plan without a rate card as plan-included', () => {
    const estimate = estimateUsageCost(
      provider('minimax-coding-plan', 'model-a'),
      'model-a',
      { inputTokens: 12_000, outputTokens: 400 },
    );
    expect(estimate.billingClass).toBe('plan-included');
    expect(estimate.costUsd).toBe(0);
    expect(formatCliSessionCost(estimate.costUsd, estimate.billingClass)).toBe('included');
    expect(formatCliNextEst(estimate.costUsd, estimate.billingClass)).toBe('included');
  });

  it('still shows dollars when a coding-plan model publishes catalogue rates', () => {
    const estimate = estimateUsageCost(
      provider('minimax-coding-plan', 'model-a', {
        costPerMillionInput: 0.3,
        costPerMillionOutput: 1.2,
      }),
      'model-a',
      { inputTokens: 1_000_000, outputTokens: 1_000_000 },
    );
    expect(estimate.billingClass).toBe('plan-included');
    expect(estimate.costUsd).toBeCloseTo(1.5, 8);
    expect(formatCliSessionCost(estimate.costUsd, estimate.billingClass)).toBe('$1.500');
    expect(formatCliNextEst(estimate.costUsd, estimate.billingClass)).toBe('~$1.500');
  });

  it('keeps local next-est as a dash and unknown payg as a dash', () => {
    expect(formatCliNextEst(0, 'local')).toBe('—');
    expect(formatCliSessionCost(null, 'payg')).toBe('—');
    expect(formatCliSessionCost(null, 'plan-included')).toBe('included');
  });
});
