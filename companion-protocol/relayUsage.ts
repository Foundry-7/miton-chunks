import type { RelayUsageSnapshot } from './contract';

/**
 * The hosted relay's in-band allowance signal (ADR-0153 §6).
 *
 * Polling `/v1/usage` tells the desktop where the month stands the next time it
 * asks; it cannot tell a host that the exchange it is running right now just
 * crossed 90%, or that the grace hour after exhaustion has started. The relay
 * therefore pushes this control frame down the already-open host socket on every
 * threshold transition, and the host renders it without decrypting anything —
 * the frame carries counters, never companion content.
 */
export interface CompanionRelayUsageControl extends RelayUsageSnapshot {
  readonly type: 'relay.usage';
  readonly serverId: string;
  /** True once the allowance is spent: no new hosted exchange is accepted. */
  readonly exhausted: boolean;
  /** End of the one-hour grace granted to an exchange that was already running. */
  readonly graceEndsAt: number | null;
}

export function encodeCompanionRelayUsageControl(control: CompanionRelayUsageControl): string {
  return JSON.stringify(control);
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Narrows a host control frame to the usage signal. Anything that is not a
 * well-formed `relay.usage` frame returns `null` so the host can fall through to
 * its other control types instead of tearing the socket down.
 */
export function decodeCompanionRelayUsageControl(
  value: unknown,
): CompanionRelayUsageControl | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.type !== 'relay.usage') return null;
  if (
    typeof record.serverId !== 'string' ||
    record.serverId.length === 0 ||
    !finiteNumber(record.acceptedCiphertextBytes) ||
    record.acceptedCiphertextBytes < 0 ||
    (record.allowanceBytes !== null &&
      (!finiteNumber(record.allowanceBytes) || record.allowanceBytes <= 0)) ||
    (record.warningLevel !== 0 &&
      record.warningLevel !== 70 &&
      record.warningLevel !== 90 &&
      record.warningLevel !== 100) ||
    !finiteNumber(record.periodStartedAt) ||
    !finiteNumber(record.periodEndsAt) ||
    typeof record.manualReview !== 'boolean' ||
    typeof record.exhausted !== 'boolean' ||
    (record.graceEndsAt !== null && !finiteNumber(record.graceEndsAt))
  ) {
    return null;
  }
  return {
    type: 'relay.usage',
    serverId: record.serverId,
    acceptedCiphertextBytes: record.acceptedCiphertextBytes,
    allowanceBytes: record.allowanceBytes as number | null,
    warningLevel: record.warningLevel,
    periodStartedAt: record.periodStartedAt,
    periodEndsAt: record.periodEndsAt,
    manualReview: record.manualReview,
    exhausted: record.exhausted,
    graceEndsAt: record.graceEndsAt as number | null,
  };
}
