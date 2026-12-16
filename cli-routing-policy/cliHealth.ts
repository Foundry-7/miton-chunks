import type { ModelHealthTier, ModelProfile, TelemetrySnapshot } from './shared-types';
import { computeHealth } from './pathfinder-shim';
import type { CliUsageRecord } from './usageLedger';

/**
 * Model-health aggregation for the CLI (Omen, ADR-0023, CLI parity).
 *
 * The desktop derives per-model telemetry from its SQLite substrate; the
 * standalone CLI derives it from its own `usage.jsonl` ledger so routing
 * stays local and offline-first. Each record carries the turn outcome,
 * duration and error/stall counts recorded at the call sites.
 */
const HEALTH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Aggregated telemetry for one (provider, model) pair over the rolling 7-day span. */
export function telemetryForModel(
  records: readonly CliUsageRecord[],
  providerId: string,
  model: string,
  now: number = Date.now(),
): TelemetrySnapshot | null {
  const windowStart = now - HEALTH_WINDOW_MS;
  let calls = 0;
  let errors = 0;
  let stalls = 0;
  let latencyTotal = 0;
  let latencySamples = 0;
  for (const record of records) {
    if (record.timestamp < windowStart) continue;
    if (record.providerId !== providerId || record.model !== model) continue;
    calls += 1;
    const recordedErrors =
      record.errorCount > 0 ? record.errorCount : record.outcome === 'error' ? 1 : 0;
    errors += recordedErrors;
    stalls += record.stallCount;
    if (record.latencyMs !== null) {
      latencyTotal += record.latencyMs;
      latencySamples += 1;
    }
  }
  if (calls === 0) return null;
  return {
    avgLatencyMs: latencySamples === 0 ? 0 : Math.round(latencyTotal / latencySamples),
    avgTokensPerSecond: 0,
    calls,
    errors,
    stalls,
    lastUpdated: new Date(now).toISOString(),
  };
}

/**
 * Attach real ledger telemetry to candidate profiles so the scoring
 * engine's speed score (and the health display) reads measured data
 * instead of the seed's zeroed snapshot.
 */
export function enrichCandidates(
  candidates: readonly ModelProfile[],
  records: readonly CliUsageRecord[],
  now: number = Date.now(),
): ModelProfile[] {
  return candidates.map((profile) => {
    const telemetry = telemetryForModel(records, profile.provider, profile.model, now);
    return telemetry === null ? profile : { ...profile, telemetry };
  });
}

export interface ModelHealthRow {
  readonly model: string;
  readonly provider: string;
  readonly tier: ModelHealthTier;
  readonly score: number;
  readonly sampleSize: number;
}

/** Per-candidate health rows for the `miton routing show` / `health show` tables. */
export function healthRows(
  candidates: readonly ModelProfile[],
  records: readonly CliUsageRecord[],
  now: number = Date.now(),
): readonly ModelHealthRow[] {
  return enrichCandidates(candidates, records, now).map((profile) => {
    const health = computeHealth(profile);
    return {
      model: profile.model,
      provider: profile.provider,
      tier: health.tier,
      score: health.score,
      sampleSize: health.sampleSize,
    };
  });
}
