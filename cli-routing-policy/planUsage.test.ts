import { describe, expect, it } from 'vitest';
import type { CliUsageRecord } from './usageLedger';
import {
  calculatePlanUsage,
  formatPlanUsage,
  inferPlanId,
  treasuryHeadroomFromUsage,
} from './planUsage';

const now = Date.UTC(2026, 7, 15, 12, 0, 0);

function record(
  timestamp: number,
  costUsd: number | null,
  providerId = 'opencode-go',
): CliUsageRecord {
  return {
    timestamp,
    projectRoot: '/work/project',
    sessionId: null,
    providerId,
    model: 'example/model-35',
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 25,
    cacheWriteTokens: 0,
    costUsd,
    costSource: costUsd === null ? 'unknown' : 'catalogue',
    billingClass: costUsd === null ? 'unknown' : 'payg',
    outcome: 'success',
    latencyMs: 1000,
    errorCount: 0,
    stallCount: 0,
  };
}

describe('CLI coding-plan allowance tracking', () => {
  it('infers Example Provider without inventing unpublished allowance windows', () => {
    expect(inferPlanId('opencode-go', 'example/model-35')).toBe('opencode-go');
    const status = calculatePlanUsage(
      'opencode-go',
      [record(now - 60_000, 2), record(now - 120_000, 1)],
      now,
    );
    expect(status?.windows).toEqual([]);
    expect(formatPlanUsage(status)).toContain(
      'This plan does not publish a structured allowance in the current catalogue.',
    );
  });

  it('counts message-based plans by observed turns and keeps unknown spend safe', () => {
    const status = calculatePlanUsage(
      'MiniMax-token-plus',
      [record(now - 60_000, null, 'minimax'), record(now - 120_000, null, 'minimax')],
      now,
    );
    expect(status?.windows[0]).toMatchObject({
      window: '5h',
      unit: 'prompts',
      used: 2,
      remaining: 298,
      unknownRecords: 0,
    });
  });

  it('does not infer a paid allowance for the free Zen route', () => {
    expect(inferPlanId('opencode-zen', 'model-a')).toBeNull();
  });

  it('reports treasury headroom from the tightest window', () => {
    expect(
      treasuryHeadroomFromUsage(
        'ollama-cloud-pro',
        'qwen3',
        'ollama',
        [record(now - 60_000, 50, 'ollama'), record(now - 120_000, 5, 'ollama')],
        now,
      ),
    ).toEqual({ status: 'critical', ratio: 55 / 60, usedUsd: 55, budgetUsd: 60 });
  });

  it('reports an exhausted window as ratio 1.0 for the budget-exhausted filter', () => {
    const headroom = treasuryHeadroomFromUsage(
      'ollama-cloud-pro',
      'qwen3',
      'ollama',
      [record(now - 60_000, 60, 'ollama'), record(now - 120_000, 1, 'ollama')],
      now,
    );
    expect(headroom?.ratio).toBe(1);
    expect(headroom?.status).toBe('critical');
  });

  it('returns undefined when no plan applies', () => {
    expect(
      treasuryHeadroomFromUsage('opencode-go', 'model-a', 'opencode-zen', [], now),
    ).toBeUndefined();
  });
});
