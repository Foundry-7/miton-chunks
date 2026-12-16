import { appendFile, mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LLMProvider } from './shared-types';
import {
  appendUsageRecord,
  createUsageAccumulator,
  readUsageRecords,
  recordAgentUsage,
  summariseUsage,
  usageLedgerPath,
} from './usageLedger';

const record = {
  timestamp: 1,
  projectRoot: '/tmp/project',
  sessionId: 'session-1',
  providerId: 'openai',
  model: 'example/model-17',
  inputTokens: 100,
  outputTokens: 50,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0.001,
  costSource: 'catalogue' as const,
  billingClass: 'payg' as const,
  outcome: 'success' as const,
  latencyMs: 1200,
  errorCount: 0,
  stallCount: 0,
};

describe('CLI usage ledger', () => {
  it('appends and summarises redacted usage records', async () => {
    const home = await mkdtemp(join(tmpdir(), 'miton-usage-'));
    await appendUsageRecord(record, home);
    await appendUsageRecord(
      {
        ...record,
        timestamp: 2,
        costUsd: null,
        costSource: 'unknown',
        billingClass: 'unknown',
        outcome: null,
        latencyMs: null,
        errorCount: 1,
        stallCount: 0,
      },
      home,
    );
    const records = await readUsageRecords(home);
    expect(records).toHaveLength(2);
    expect(records[1]).toMatchObject({ outcome: null, latencyMs: null, errorCount: 1 });
    expect(summariseUsage(records)).toEqual({
      turns: 2,
      inputTokens: 200,
      outputTokens: 100,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      cacheHitPercent: 0,
      costUsd: 0.001,
      unknownCostTurns: 1,
      billingClasses: {
        payg: 1,
        'free-tier': 0,
        'plan-included': 0,
        local: 0,
        unknown: 1,
      },
    });
  });

  it('records usage accumulated by a one-shot agent run', async () => {
    const home = await mkdtemp(join(tmpdir(), 'miton-usage-'));
    const provider: LLMProvider = {
      info: {
        id: 'ollama',
        name: 'Ollama',
        providerType: 'ollama',
        requiresCredentials: false,
        models: [],
      },
      async *stream() {
        return;
      },
    };
    const accumulator = createUsageAccumulator(provider, 'local-model');
    accumulator.add({ inputTokens: 12, outputTokens: 8 });
    await recordAgentUsage({
      accumulator,
      projectRoot: '/tmp/project',
      sessionId: 'session-2',
      providerId: provider.info.id,
      model: 'local-model',
      home,
    });

    const records = await readUsageRecords(home);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      inputTokens: 12,
      outputTokens: 8,
      costUsd: 0,
      costSource: 'local',
    });
  });

  it('records failed zero-token turns so health sees them', async () => {
    const home = await mkdtemp(join(tmpdir(), 'miton-usage-'));
    const provider: LLMProvider = {
      info: {
        id: 'ollama',
        name: 'Ollama',
        providerType: 'ollama',
        requiresCredentials: false,
        models: [],
      },
      async *stream() {
        return;
      },
    };
    const accumulator = createUsageAccumulator(provider, 'local-model');
    await recordAgentUsage({
      accumulator,
      projectRoot: '/tmp/project',
      sessionId: 'session-3',
      providerId: provider.info.id,
      model: 'local-model',
      home,
      outcome: 'error',
      latencyMs: 9000,
      errorCount: 1,
    });

    const records = await readUsageRecords(home);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      costSource: 'catalogue',
      outcome: 'error',
      latencyMs: 9000,
      errorCount: 1,
    });
  });

  it('records zero-token cancellations without charging them', async () => {
    const home = await mkdtemp(join(tmpdir(), 'miton-usage-'));
    const provider: LLMProvider = {
      info: {
        id: 'ollama',
        name: 'Ollama',
        providerType: 'ollama',
        requiresCredentials: false,
        models: [],
      },
      async *stream() {
        return;
      },
    };
    await recordAgentUsage({
      accumulator: createUsageAccumulator(provider, 'local-model'),
      projectRoot: '/tmp/project',
      sessionId: 'session-cancelled',
      providerId: provider.info.id,
      model: 'local-model',
      home,
      outcome: 'aborted',
      latencyMs: 120,
    });

    await expect(readUsageRecords(home)).resolves.toEqual([
      expect.objectContaining({
        sessionId: 'session-cancelled',
        outcome: 'aborted',
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
      }),
    ]);
  });

  it('tolerates legacy rows without health fields', async () => {
    const home = await mkdtemp(join(tmpdir(), 'miton-usage-'));
    await mkdir(join(home, '.miton'), { recursive: true });
    await appendFile(
      usageLedgerPath(home),
      `${JSON.stringify({
        timestamp: 1,
        projectRoot: '/p',
        sessionId: null,
        providerId: 'x',
        model: 'm',
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: 1,
        costSource: 'catalogue',
        billingClass: 'payg',
      })}\n`,
      'utf8',
    );
    const records = await readUsageRecords(home);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      outcome: null,
      latencyMs: null,
      errorCount: 0,
      stallCount: 0,
    });
  });

  it('honours MITON_CONFIG_DIR for the usage ledger', async () => {
    const home = await mkdtemp(join(tmpdir(), 'miton-usage-'));
    const configRoot = join(home, 'portable-config');
    const env = { MITON_CONFIG_DIR: configRoot };
    await appendUsageRecord(record, home, env);

    expect(usageLedgerPath(home, env)).toBe(join(configRoot, 'usage.jsonl'));
    expect(await readUsageRecords(home, env)).toHaveLength(1);
  });
});
