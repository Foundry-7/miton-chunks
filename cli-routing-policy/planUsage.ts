import { getPaidPlan } from './paid-plans';
import type {
  PaidPlanEntry,
  PlanUsageCap,
  PlanUsageWindow,
  SharedSpendHeadroom,
  UsageCapWindow,
} from './shared-types';
import type { CliUsageRecord } from './usageLedger';
import { readUsageRecords } from './usageLedger';
import { vendoredFreeModelIds } from '../catalogue-client/modelsDevCatalogue';

export interface PlanWindowStatus {
  readonly window: UsageCapWindow;
  readonly limit: number;
  readonly unit: PlanUsageWindow['unit'];
  readonly used: number | null;
  readonly remaining: number | null;
  readonly percentUsed: number | null;
  readonly resetAt: number | null;
  readonly rolling: boolean;
  readonly unknownRecords: number;
  readonly note?: string;
}
export interface PlanUsageStatus {
  readonly plan: PaidPlanEntry;
  readonly windows: readonly PlanWindowStatus[];
  readonly observedRecords: number;
  readonly source: 'local-estimate';
}

function capWindows(cap: PlanUsageCap | undefined): readonly PlanUsageWindow[] {
  if (cap === undefined) return [];
  const secondary =
    cap.secondaryWindow === undefined || cap.secondaryLimit === undefined
      ? []
      : [
          {
            window: cap.secondaryWindow,
            limit: cap.secondaryLimit,
            unit: cap.unit,
            ...(cap.note === undefined ? {} : { note: cap.note }),
          },
        ];
  return [
    {
      window: cap.window,
      limit: cap.limit,
      unit: cap.unit,
      ...(cap.note === undefined ? {} : { note: cap.note }),
    },
    ...secondary,
    ...(cap.additionalWindows ?? []),
  ];
}

function startOfUtcDay(now: number): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function startOfUtcWeek(now: number): number {
  const date = new Date(startOfUtcDay(now));
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  return date.getTime() - mondayOffset * 86_400_000;
}

function startOfUtcMonth(now: number): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

function windowBounds(
  window: UsageCapWindow,
  now: number,
): { start: number; resetAt: number | null; rolling: boolean } {
  switch (window) {
    case '5h':
      return { start: now - 5 * 3_600_000, resetAt: null, rolling: true };
    case 'day': {
      const start = startOfUtcDay(now);
      return { start, resetAt: start + 86_400_000, rolling: false };
    }
    case 'weekly': {
      const start = startOfUtcWeek(now);
      return { start, resetAt: start + 7 * 86_400_000, rolling: false };
    }
    case 'monthly': {
      const start = startOfUtcMonth(now);
      const next = new Date(start);
      next.setUTCMonth(next.getUTCMonth() + 1);
      return { start, resetAt: next.getTime(), rolling: false };
    }
    case 'permanent':
      return { start: 0, resetAt: null, rolling: false };
  }
}

function usageValue(
  unit: PlanUsageWindow['unit'],
  records: readonly CliUsageRecord[],
): { value: number | null; unknownRecords: number } {
  if (unit === 'messages' || unit === 'prompts' || unit === 'hours' || unit === 'usage-units') {
    return { value: unit === 'hours' ? records.length : records.length, unknownRecords: 0 };
  }
  if (unit === 'tokens') {
    return {
      value: records.reduce(
        (total, record) =>
          total +
          record.inputTokens +
          record.outputTokens +
          record.cacheReadTokens +
          record.cacheWriteTokens,
        0,
      ),
      unknownRecords: 0,
    };
  }
  const unknownRecords = records.filter((record) => record.costUsd === null).length;
  return {
    value:
      unknownRecords > 0
        ? null
        : records.reduce((total, record) => total + (record.costUsd ?? 0), 0),
    unknownRecords,
  };
}

function recordBelongsToPlan(record: CliUsageRecord, plan: PaidPlanEntry): boolean {
  if (record.providerId === plan.providerId) return true;
  return (
    plan.providerId === 'opencode' &&
    (record.providerId === 'opencode-go' || record.providerId === 'opencode-zen')
  );
}

function capStatus(
  cap: PlanUsageWindow,
  records: readonly CliUsageRecord[],
  now: number,
): PlanWindowStatus {
  const bounds = windowBounds(cap.window, now);
  const windowRecords = records.filter((record) => record.timestamp >= bounds.start);
  const usage = usageValue(cap.unit, windowRecords);
  const remaining = usage.value === null ? null : Math.max(0, cap.limit - usage.value);
  return {
    window: cap.window,
    limit: cap.limit,
    unit: cap.unit,
    used: usage.value,
    remaining,
    percentUsed: usage.value === null ? null : Math.min(100, (usage.value / cap.limit) * 100),
    resetAt: bounds.resetAt,
    rolling: bounds.rolling,
    unknownRecords: usage.unknownRecords,
    ...(cap.note === undefined ? {} : { note: cap.note }),
  };
}

export function inferPlanId(
  providerId: string,
  model: string,
  configuredPlanId?: string,
): string | null {
  if (configuredPlanId !== undefined && getPaidPlan(configuredPlanId) !== undefined) {
    return configuredPlanId;
  }
  if (providerId === 'opencode-go') return 'opencode-go';
  if (providerId === 'opencode-zen') {
    const free = vendoredFreeModelIds().has(model);
    return free ? null : 'opencode-zen-payg';
  }
  return null;
}

export function calculatePlanUsage(
  planId: string,
  records: readonly CliUsageRecord[],
  now: number = Date.now(),
): PlanUsageStatus | null {
  const plan = getPaidPlan(planId);
  if (plan === undefined) return null;
  const relevantRecords = records.filter((record) => recordBelongsToPlan(record, plan));
  return {
    plan,
    windows: capWindows(plan.cap).map((cap) => capStatus(cap, relevantRecords, now)),
    observedRecords: relevantRecords.length,
    source: 'local-estimate',
  };
}

/**
 * Pathfinder `treasuryHeadroom` for the active plan (ADR-0110 parity).
 *
 * The engine filters `budget-exhausted` candidates when
 * `crossFeed.treasuryHeadroom.ratio >= 1.0` and applies a headroom
 * penalty once the ratio passes 0.8. Windows whose usage is unknown
 * (null `used`) are skipped; `usedUsd`/`budgetUsd` are populated only
 * for USD-unit windows.
 */
/**
 * ADR-0258 — load the CLI usage ledger and resolve treasury headroom for
 * Forge's third `optimise()` argument (desktop parity with
 * `crossFeed.treasuryHeadroom`).
 */
export async function loadCliTreasuryHeadroom(
  planId: string | undefined,
  model: string,
  providerId: string,
  home?: string,
  now: number = Date.now(),
): Promise<SharedSpendHeadroom | null> {
  if (planId === undefined) return null;
  const records = await readUsageRecords(home);
  return treasuryHeadroomFromUsage(planId, model, providerId, records, now) ?? null;
}

export function treasuryHeadroomFromUsage(
  planId: string,
  model: string,
  providerId: string,
  records: readonly CliUsageRecord[],
  now: number = Date.now(),
): SharedSpendHeadroom | undefined {
  const resolvedPlan = inferPlanId(providerId, model, planId);
  if (resolvedPlan === null) return undefined;
  const status = calculatePlanUsage(resolvedPlan, records, now);
  if (status === null) return undefined;
  let worstRatio = 0;
  let usedUsd = 0;
  let budgetUsd = 0;
  for (const window of status.windows) {
    if (window.used === null || window.limit <= 0) continue;
    const ratio =
      window.remaining !== null && window.remaining <= 0
        ? 1
        : Math.min(1, window.used / window.limit);
    if (ratio > worstRatio) {
      worstRatio = ratio;
      if (window.unit === 'usd') {
        usedUsd = window.used;
        budgetUsd = window.limit;
      }
    }
  }
  if (worstRatio <= 0) return undefined;
  return {
    status: worstRatio >= 0.9 ? 'critical' : worstRatio >= 0.7 ? 'warning' : 'normal',
    ratio: worstRatio,
    usedUsd,
    budgetUsd,
  };
}

function formatAllowance(value: number | null, unit: PlanUsageWindow['unit']): string {
  if (value === null) return 'unknown';
  if (unit === 'usd') return `$${value.toFixed(2)}`;
  if (unit === 'tokens') return `${Math.round(value).toLocaleString()} tokens`;
  return `${Math.round(value).toLocaleString()} ${unit}`;
}

function windowLabel(window: UsageCapWindow): string {
  switch (window) {
    case '5h':
      return '5h';
    case 'weekly':
      return 'weekly';
    case 'monthly':
      return 'monthly';
    case 'day':
      return 'daily';
    case 'permanent':
      return 'total';
  }
}

export function formatPlanUsage(status: PlanUsageStatus | null): readonly string[] {
  if (status === null) return ['No coding-plan allowance is selected or available.'];
  const lines = [
    `Plan: ${status.plan.displayName}`,
    'Allowance tracking: local estimate from the Miton usage ledger.',
  ];
  if (status.windows.length === 0) {
    lines.push('This plan does not publish a structured allowance in the current catalogue.');
    return lines;
  }
  for (const window of status.windows) {
    const reset =
      window.rolling || window.resetAt === null
        ? 'rolling'
        : `resets ${new Date(window.resetAt).toISOString()}`;
    const unknown = window.unknownRecords > 0 ? ` · ${window.unknownRecords} unknown` : '';
    lines.push(
      `${windowLabel(window.window)}: ${formatAllowance(window.used, window.unit)} used / ${formatAllowance(window.limit, window.unit)} · ${formatAllowance(window.remaining, window.unit)} remaining · ${reset}${unknown}`,
    );
  }
  return lines;
}
