import { describe, expect, it } from 'vitest';
import { seedToProfile } from './pathfinder-shim';
import { MODELS_SEED } from './pathfinder-shim';
import type { CliUsageRecord, CliTurnOutcome } from './usageLedger';
import { enrichCandidates, healthRows, telemetryForModel } from './cliHealth';

const now = Date.UTC(2026, 7, 15, 12, 0, 0);
const HAUKU = MODELS_SEED.find(
  (entry) => entry.provider === 'anthropic' && entry.model === 'example/model-28',
);
const SONNET = MODELS_SEED.find(
  (entry) => entry.provider === 'anthropic' && entry.model === 'example/model-1',
);

function record(
  providerId: string,
  model: string,
  latencyMs: number | null,
  outcome: CliTurnOutcome = 'success',
  errorCount = 0,
  timestamp = now - 60_000,
): CliUsageRecord {
  return {
    timestamp,
    projectRoot: '/work/project',
    sessionId: 'session-1',
    providerId,
    model,
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 25,
    cacheWriteTokens: 0,
    costUsd: 0.001,
    costSource: 'catalogue',
    billingClass: 'payg',
    outcome,
    latencyMs,
    errorCount,
    stallCount: 0,
  };
}

describe('CLI model-health aggregation (Omen parity)', () => {
  it('aggregates ledger rows into a telemetry snapshot over the rolling window', () => {
    const snapshot = telemetryForModel(
      [
        record('anthropic', 'example/model-28', 1000),
        record('anthropic', 'example/model-28', 3000),
        record('anthropic', 'example/model-28', 5000),
        record('anthropic', 'example/model-28', null, 'error', 1),
        record('anthropic', 'example/model-28', 9000, 'error', 2),
        record('anthropic', 'example/model-28', 0, 'success', 0, now - 8 * 86_400_000),
      ],
      'anthropic',
      'example/model-28',
      now,
    );
    expect(snapshot).not.toBeNull();
    expect(snapshot).toMatchObject({
      calls: 5,
      errors: 3,
      stalls: 0,
      avgLatencyMs: 4500,
    });
  });

  it('returns null when the model has no rows and ignores other models', () => {
    expect(
      telemetryForModel(
        [record('anthropic', 'example/model-1', 1000)],
        'anthropic',
        'example/model-27',
        now,
      ),
    ).toBeNull();
    expect(telemetryForModel([], 'anthropic', 'example/model-28', now)).toBeNull();
  });

  it('enriches only candidates with ledger history', () => {
    if (HAUKU === undefined || SONNET === undefined) throw new Error('seed fixture missing');
    const candidates = [seedToProfile(HAUKU), seedToProfile(SONNET)];
    const enriched = enrichCandidates(
      candidates,
      [record('anthropic', 'example/model-28', 2000)],
      now,
    );
    expect(enriched[0]?.telemetry.calls).toBe(1);
    expect(enriched[0]?.telemetry.avgLatencyMs).toBe(2000);
    expect(enriched[1]?.telemetry.calls).toBe(0);
  });

  it('reports unknown health below the minimum sample size and tiers above it', () => {
    if (HAUKU === undefined) throw new Error('seed fixture missing');
    const candidate = seedToProfile(HAUKU);
    const single = healthRows([candidate], [record('anthropic', 'example/model-28', 100)], now);
    expect(single[0]).toMatchObject({ tier: 'unknown', score: 0, sampleSize: 1 });

    const rows = healthRows(
      [candidate],
      [
        record('anthropic', 'example/model-28', 500),
        record('anthropic', 'example/model-28', 600),
        record('anthropic', 'example/model-28', 700),
        record('anthropic', 'example/model-28', 800),
        record('anthropic', 'example/model-28', 900),
        record('anthropic', 'example/model-28', 1000),
      ],
      now,
    );
    expect(rows[0]).toMatchObject({ tier: 'healthy', sampleSize: 6 });
  });
});
