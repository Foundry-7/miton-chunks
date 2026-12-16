export type CompanionPlanClass = 'community' | 'lifetime' | 'subscriber';

const GIB = 1_073_741_824;

/**
 * ADR-0153 §6: at 100% the exchange that is already running may finish, for at
 * most one hour. Exported so the relay can publish the same deadline to the host
 * rather than re-deriving it.
 */
export const COMPANION_RELAY_GRACE_MS = 3_600_000;
const ACTIVE_EXCHANGE_GRACE_MS = COMPANION_RELAY_GRACE_MS;

export interface RelayEntitlementDecision {
  allowanceBytes: number | null;
  warningLevel: 0 | 70 | 90 | 100;
  acceptsNewExchange: boolean;
  acceptsFrame: boolean;
  manualReview: boolean;
}

export function evaluateRelayEntitlement(
  planClass: CompanionPlanClass,
  acceptedCiphertextBytes: number,
  activeExchangeStartedAt: number | null,
  now: number,
): RelayEntitlementDecision {
  const allowanceBytes =
    planClass === 'community' ? GIB : planClass === 'lifetime' ? 10 * GIB : null;
  if (allowanceBytes === null) {
    return {
      allowanceBytes: null,
      warningLevel: 0,
      acceptsNewExchange: true,
      acceptsFrame: true,
      manualReview: acceptedCiphertextBytes >= 250 * GIB,
    };
  }
  const ratio = Math.max(0, acceptedCiphertextBytes) / allowanceBytes;
  const warningLevel = ratio >= 1 ? 100 : ratio >= 0.9 ? 90 : ratio >= 0.7 ? 70 : 0;
  const exhausted = warningLevel === 100;
  const insideGrace =
    exhausted &&
    activeExchangeStartedAt !== null &&
    now >= activeExchangeStartedAt &&
    now - activeExchangeStartedAt < ACTIVE_EXCHANGE_GRACE_MS;
  return {
    allowanceBytes,
    warningLevel,
    acceptsNewExchange: !exhausted,
    acceptsFrame: !exhausted || insideGrace,
    manualReview: false,
  };
}
