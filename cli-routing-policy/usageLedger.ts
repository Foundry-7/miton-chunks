import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LLMProvider, TokenUsage } from './shared-types';
import { cliConfigDir, cliHomeDir } from './cliPaths';
import { cacheHitPercent } from './modelDetails';
import { estimateUsageCost, type UsageBillingClass } from './usageCost';

const LEDGER_FILE = 'usage.jsonl';

/** How a recorded turn ended. `null` on rows written before health tracking. */
export type CliTurnOutcome = 'success' | 'error' | 'aborted' | 'timeout';

export interface CliUsageRecord {
  readonly timestamp: number;
  readonly projectRoot: string;
  readonly sessionId: string | null;
  readonly providerId: string;
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly costUsd: number | null;
  readonly costSource: 'catalogue' | 'custom' | 'local' | 'unknown';
  readonly billingClass: UsageBillingClass;
  /** Turn outcome for model-health aggregation. `null` on legacy rows. */
  readonly outcome: CliTurnOutcome | null;
  /** Turn duration in milliseconds (health speed signal). `null` when unknown. */
  readonly latencyMs: number | null;
  /** Number of failed calls inside the turn (health error signal). */
  readonly errorCount: number;
  /** Number of stalled calls inside the turn (health stall signal). */
  readonly stallCount: number;
}

export interface UsageTotals {
  readonly turns: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly cacheHitPercent: number | null;
  readonly costUsd: number | null;
  readonly unknownCostTurns: number;
  readonly billingClasses: Readonly<Record<UsageBillingClass, number>>;
}

export interface UsageSnapshot {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly costUsd: number;
  readonly costKnown: boolean;
  readonly costSource: CliUsageRecord['costSource'];
  readonly billingClass: UsageBillingClass;
}

export interface UsageAccumulator {
  add(usage: TokenUsage): void;
  snapshot(): UsageSnapshot;
}

export function createUsageAccumulator(provider: LLMProvider, model: string): UsageAccumulator {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let costUsd = 0;
  let costKnown = true;
  let costSource: CliUsageRecord['costSource'] = 'unknown';
  let billingClass: UsageBillingClass = 'unknown';

  return {
    add: (usage) => {
      inputTokens += usage.inputTokens;
      outputTokens += usage.outputTokens;
      cacheReadTokens += usage.cacheReadTokens ?? 0;
      cacheWriteTokens += usage.cacheWriteTokens ?? 0;
      const estimate = estimateUsageCost(provider, model, usage);
      if (estimate.costUsd === null) {
        costKnown = false;
        costSource = 'unknown';
        billingClass = estimate.billingClass;
      } else {
        costUsd += estimate.costUsd;
        if (costKnown) {
          costSource = estimate.source;
          billingClass = estimate.billingClass;
        }
      }
    },
    snapshot: () => ({
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      costUsd,
      costKnown,
      costSource: costKnown ? costSource : 'unknown',
      billingClass: costKnown ? billingClass : 'unknown',
    }),
  };
}

export async function recordAgentUsage(args: {
  readonly accumulator: UsageAccumulator;
  readonly projectRoot: string;
  readonly sessionId: string | null;
  readonly providerId: string;
  readonly model: string;
  readonly outcome?: CliTurnOutcome;
  readonly latencyMs?: number | null;
  readonly errorCount?: number;
  readonly stallCount?: number;
  readonly home?: string;
}): Promise<void> {
  const usage = args.accumulator.snapshot();
  const zeroUsage = usage.inputTokens === 0 && usage.outputTokens === 0;
  if (zeroUsage && (args.outcome === undefined || args.outcome === 'success')) return;
  const terminalWithoutUsage = zeroUsage;
  await appendUsageRecord(
    {
      timestamp: Date.now(),
      projectRoot: args.projectRoot,
      sessionId: args.sessionId,
      providerId: args.providerId,
      model: args.model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      cacheWriteTokens: usage.cacheWriteTokens,
      costUsd: terminalWithoutUsage ? 0 : usage.costKnown ? usage.costUsd : null,
      costSource: terminalWithoutUsage ? 'catalogue' : usage.costSource,
      billingClass: usage.billingClass,
      outcome: args.outcome ?? null,
      latencyMs: args.latencyMs ?? null,
      errorCount: args.errorCount ?? 0,
      stallCount: args.stallCount ?? 0,
    },
    args.home,
  );
}

export function usageLedgerPath(
  home: string = cliHomeDir(),
  env: NodeJS.ProcessEnv = process.env,
): string {
  return join(cliConfigDir(home, env), LEDGER_FILE);
}

export async function appendUsageRecord(
  record: CliUsageRecord,
  home: string = cliHomeDir(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  await mkdir(cliConfigDir(home, env), { recursive: true });
  await appendFile(usageLedgerPath(home, env), `${JSON.stringify(record)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseRecord(value: unknown): CliUsageRecord | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.timestamp !== 'number' ||
    typeof value.projectRoot !== 'string' ||
    typeof value.providerId !== 'string' ||
    typeof value.model !== 'string' ||
    typeof value.inputTokens !== 'number' ||
    typeof value.outputTokens !== 'number' ||
    typeof value.cacheReadTokens !== 'number' ||
    typeof value.cacheWriteTokens !== 'number' ||
    !(typeof value.costUsd === 'number' || value.costUsd === null) ||
    !['catalogue', 'custom', 'local', 'unknown'].includes(value.costSource as string)
  ) {
    return null;
  }
  const billingClass =
    value.billingClass === 'payg' ||
    value.billingClass === 'free-tier' ||
    value.billingClass === 'plan-included' ||
    value.billingClass === 'local' ||
    value.billingClass === 'unknown'
      ? value.billingClass
      : value.costSource === 'local'
        ? 'local'
        : value.costUsd === null
          ? 'unknown'
          : 'payg';
  const outcome =
    value.outcome === 'success' ||
    value.outcome === 'error' ||
    value.outcome === 'aborted' ||
    value.outcome === 'timeout'
      ? value.outcome
      : null;
  return {
    timestamp: value.timestamp,
    projectRoot: value.projectRoot,
    sessionId: typeof value.sessionId === 'string' ? value.sessionId : null,
    providerId: value.providerId,
    model: value.model,
    inputTokens: value.inputTokens,
    outputTokens: value.outputTokens,
    cacheReadTokens: value.cacheReadTokens,
    cacheWriteTokens: value.cacheWriteTokens,
    costUsd: value.costUsd,
    costSource: value.costSource as CliUsageRecord['costSource'],
    billingClass,
    outcome,
    latencyMs:
      typeof value.latencyMs === 'number' &&
      Number.isFinite(value.latencyMs) &&
      value.latencyMs >= 0
        ? value.latencyMs
        : null,
    errorCount:
      typeof value.errorCount === 'number' &&
      Number.isInteger(value.errorCount) &&
      value.errorCount >= 0
        ? value.errorCount
        : 0,
    stallCount:
      typeof value.stallCount === 'number' &&
      Number.isInteger(value.stallCount) &&
      value.stallCount >= 0
        ? value.stallCount
        : 0,
  };
}

export async function readUsageRecords(
  home: string = cliHomeDir(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<readonly CliUsageRecord[]> {
  try {
    const raw = await readFile(usageLedgerPath(home, env), 'utf8');
    return raw.split(/\r?\n/).flatMap((line) => {
      if (line.trim().length === 0) return [];
      try {
        const parsed = parseRecord(JSON.parse(line) as unknown);
        return parsed === null ? [] : [parsed];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

export function summariseUsage(records: readonly CliUsageRecord[]): UsageTotals {
  let costUsd = 0;
  let unknownCostTurns = 0;
  const billingClasses: Record<UsageBillingClass, number> = {
    payg: 0,
    'free-tier': 0,
    'plan-included': 0,
    local: 0,
    unknown: 0,
  };
  const inputTokens = records.reduce((total, record) => total + record.inputTokens, 0);
  const cacheReadTokens = records.reduce((total, record) => total + record.cacheReadTokens, 0);
  const cacheWriteTokens = records.reduce((total, record) => total + record.cacheWriteTokens, 0);
  for (const record of records) {
    billingClasses[record.billingClass] += 1;
    if (record.costUsd === null) unknownCostTurns += 1;
    else costUsd += record.costUsd;
  }
  return {
    turns: records.length,
    inputTokens,
    outputTokens: records.reduce((total, record) => total + record.outputTokens, 0),
    cacheReadTokens,
    cacheWriteTokens,
    cacheHitPercent: cacheHitPercent({ inputTokens, cacheReadTokens, cacheWriteTokens }),
    costUsd: unknownCostTurns === records.length && records.length > 0 ? null : costUsd,
    unknownCostTurns,
    billingClasses,
  };
}
