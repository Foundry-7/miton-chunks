import type {
  CompanionError,
  CompanionPlatform,
  CompanionTransport,
  RelayCandidate,
} from './contract';
import { evaluateRelayEntitlement, type CompanionPlanClass } from './entitlement';

/**
 * Phase 18.7 — one cross-platform answer to "which way may this device reach its
 * host right now, and in what order?".
 *
 * Before this existed the iOS/Android client, the PWA and the desktop each
 * carried their own ordering. They agreed by coincidence rather than by
 * construction, and neither client subtracted a hosted relay the account is no
 * longer entitled to use — the device only learned that after connecting and
 * being refused. The device × transport × entitlement matrix is a property of
 * the protocol, so it belongs here with the rest of the protocol.
 */

export type CompanionRelayTransport = Exclude<CompanionTransport, 'direct' | 'lan-direct'>;

/**
 * A browser has no local-network exception: it cannot open a `ws://` socket to a
 * private address from an `https://` origin, and it has no way to discover one.
 * Native and desktop clients can. This is the device half of the matrix and the
 * only place it is written down.
 */
export function platformSupportsDirectTransport(platform: CompanionPlatform): boolean {
  return platform !== 'pwa';
}

export interface CompanionTransportPreference {
  readonly serverId: string | null;
  readonly transport: CompanionRelayTransport | null;
}

export interface CompanionEntitlementState {
  readonly planClass: CompanionPlanClass;
  readonly acceptedCiphertextBytes: number;
  /** Start of an exchange already in flight, for the ADR-0153 §6 one-hour grace. */
  readonly activeExchangeStartedAt: number | null;
}

export type CompanionTransportExclusionReason =
  /** The device cannot speak this transport at all — e.g. a browser and direct LAN. */
  | 'platform-unsupported'
  /** The Miton hosted allowance for this period is spent and no grace applies. */
  | 'hosted-allowance-exhausted';

export interface CompanionTransportAttempt {
  readonly transport: CompanionTransport;
  readonly endpoint: string;
  /** `null` for direct LAN candidates, which carry no relay server identity. */
  readonly serverId: string | null;
  readonly priority: number;
  readonly grant?: string;
  readonly refreshToken?: string;
}

export interface CompanionTransportExclusion {
  readonly transport: CompanionTransport;
  readonly serverId: string | null;
  readonly reason: CompanionTransportExclusionReason;
}

export interface CompanionTransportPlan {
  readonly attempts: readonly CompanionTransportAttempt[];
  readonly excluded: readonly CompanionTransportExclusion[];
  /**
   * Set only when `attempts` is empty: the error the surface should show instead
   * of dialling nothing. `hosted_allowance_exhausted` when the allowance is the
   * reason there is nothing left to try, otherwise `transport_unavailable`.
   */
  readonly blocked: CompanionError | null;
}

export interface CompanionTransportPlanInput {
  readonly platform: CompanionPlatform;
  readonly directCandidates?: readonly string[];
  readonly relayCandidates?: readonly RelayCandidate[];
  readonly preference?: CompanionTransportPreference | null;
  /** Omit when the account's hosted allowance is not known yet; nothing is subtracted. */
  readonly entitlement?: CompanionEntitlementState | null;
  readonly now?: number;
}

function preferenceRank(
  candidate: RelayCandidate,
  preference: CompanionTransportPreference | null | undefined,
): number {
  if (!preference) return 1;
  if (preference.serverId) return candidate.serverId === preference.serverId ? 0 : 1;
  if (preference.transport) return candidate.transport === preference.transport ? 0 : 1;
  return 1;
}

/**
 * Direct LAN is always attempted before any relay on a platform that has it: it
 * is faster, it is free, and it never touches Miton infrastructure. Relays then
 * follow the stored preference, then their own priority.
 */
export function planCompanionTransports(
  input: CompanionTransportPlanInput,
): CompanionTransportPlan {
  const attempts: CompanionTransportAttempt[] = [];
  const excluded: CompanionTransportExclusion[] = [];
  const directCandidates = input.directCandidates ?? [];
  const relayCandidates = input.relayCandidates ?? [];

  if (platformSupportsDirectTransport(input.platform)) {
    for (const [index, endpoint] of directCandidates.entries()) {
      attempts.push({ transport: 'direct', endpoint, serverId: null, priority: index });
    }
  } else {
    for (const endpoint of directCandidates) {
      excluded.push({ transport: 'direct', serverId: null, reason: 'platform-unsupported' });
      void endpoint;
    }
  }

  const hostedBlocked =
    input.entitlement !== null && input.entitlement !== undefined
      ? !evaluateRelayEntitlement(
          input.entitlement.planClass,
          input.entitlement.acceptedCiphertextBytes,
          input.entitlement.activeExchangeStartedAt,
          input.now ?? Date.now(),
        ).acceptsNewExchange
      : false;

  const ordered = [...relayCandidates].sort((left, right) => {
    const rank = preferenceRank(left, input.preference) - preferenceRank(right, input.preference);
    return rank !== 0 ? rank : left.priority - right.priority;
  });

  for (const candidate of ordered) {
    // Only the Miton hosted relay is metered against the account allowance. A
    // personal Cloudflare or self-hosted relay is the user's own capacity and
    // stays reachable when the hosted allowance is spent.
    if (hostedBlocked && candidate.transport === 'hosted-relay') {
      excluded.push({
        transport: candidate.transport,
        serverId: candidate.serverId,
        reason: 'hosted-allowance-exhausted',
      });
      continue;
    }
    attempts.push({
      transport: candidate.transport,
      endpoint: candidate.endpoint,
      serverId: candidate.serverId,
      priority: candidate.priority,
      ...(candidate.grant === undefined ? {} : { grant: candidate.grant }),
      ...(candidate.refreshToken === undefined ? {} : { refreshToken: candidate.refreshToken }),
    });
  }

  let blocked: CompanionError | null = null;
  if (attempts.length === 0) {
    const allowanceIsTheReason =
      excluded.length > 0 &&
      excluded.some((entry) => entry.reason === 'hosted-allowance-exhausted') &&
      excluded.every((entry) => entry.reason === 'hosted-allowance-exhausted');
    blocked = allowanceIsTheReason
      ? { code: 'hosted_allowance_exhausted', retryable: false }
      : { code: 'transport_unavailable', retryable: true };
  }

  return { attempts, excluded, blocked };
}

export function relayTransportLabel(transport: CompanionRelayTransport): string {
  switch (transport) {
    case 'hosted-relay':
      return 'Miton hosted relay';
    case 'personal-relay':
      return 'Personal Cloudflare relay';
    case 'self-hosted-relay':
      return 'Self-hosted relay';
    default: {
      const exhaustive: never = transport;
      return exhaustive;
    }
  }
}

export function companionTransportLabel(transport: CompanionTransport): string {
  if (transport === 'direct') return 'Direct on this network';
  if (transport === 'lan-direct') return 'Direct to another computer';
  return relayTransportLabel(transport);
}

/** Operator- and support-facing reason copy for a transport the plan subtracted. */
export function companionTransportExclusionCopy(exclusion: CompanionTransportExclusion): string {
  switch (exclusion.reason) {
    case 'platform-unsupported':
      return `${companionTransportLabel(exclusion.transport)} is not available in this browser.`;
    case 'hosted-allowance-exhausted':
      return `${companionTransportLabel(exclusion.transport)} is unavailable until the allowance period resets.`;
    default: {
      const exhaustive: never = exclusion.reason;
      return exhaustive;
    }
  }
}
