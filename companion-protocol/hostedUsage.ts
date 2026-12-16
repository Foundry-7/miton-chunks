import type { RelayUsageSnapshot } from './contract';
import type { CompanionEntitlementState } from './transportPlan';
import { fetchWithCompanionTimeout } from './fetchTimeout';

/**
 * Phase 18.7 — one hosted-allowance read and one set of allowance words for
 * every client. The Durable Object broadcasts `relay.usage` control frames to
 * *host* sockets only, so a device (native or browser) polls this endpoint after
 * pair/resume rather than waiting for a frame that never arrives on its side.
 */

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Shaped to accept either a `RelayCandidate` or a planned transport attempt —
 * an attempt on the direct LAN route carries no `serverId`, and asking about its
 * hosted allowance is simply not a question.
 */
export interface HostedRelayUsageQuery {
  readonly transport: string;
  readonly endpoint: string;
  readonly serverId: string | null;
  readonly grant?: string;
}

export function hostedRelayUsageUrl(
  candidate: HostedRelayUsageQuery & { readonly serverId: string },
): string {
  const url = new URL(candidate.endpoint);
  url.protocol = 'https:';
  url.search = '';
  url.pathname = `/v1/usage/${encodeURIComponent(candidate.serverId)}`;
  return url.toString();
}

/** Returns `null` for anything that is not a granted Miton hosted relay. */
export async function fetchHostedRelayUsage(
  candidate: HostedRelayUsageQuery | null | undefined,
): Promise<RelayUsageSnapshot | null> {
  if (!candidate?.grant || candidate.transport !== 'hosted-relay' || !candidate.serverId) {
    return null;
  }
  const response = await fetchWithCompanionTimeout(
    hostedRelayUsageUrl({ ...candidate, serverId: candidate.serverId }),
    {
      headers: { Authorization: `Bearer ${candidate.grant}`, Accept: 'application/json' },
      cache: 'no-store',
    },
  );
  if (!response.ok) {
    throw new Error(`Hosted relay usage request failed with HTTP ${response.status}`);
  }
  return decodeHostedRelayUsage(await response.json());
}

export function decodeHostedRelayUsage(value: unknown): RelayUsageSnapshot {
  const data = record(value);
  if (
    !data ||
    typeof data.acceptedCiphertextBytes !== 'number' ||
    (data.allowanceBytes !== null && typeof data.allowanceBytes !== 'number') ||
    (data.warningLevel !== 0 &&
      data.warningLevel !== 70 &&
      data.warningLevel !== 90 &&
      data.warningLevel !== 100) ||
    typeof data.periodStartedAt !== 'number' ||
    typeof data.periodEndsAt !== 'number' ||
    typeof data.manualReview !== 'boolean'
  ) {
    throw new Error('Hosted relay usage response is invalid');
  }
  return data as unknown as RelayUsageSnapshot;
}

export function relayUsageDescription(usage: RelayUsageSnapshot): string {
  if (usage.allowanceBytes === null) {
    return usage.manualReview
      ? 'No visible monthly cap. This month’s use is flagged for a manual review; nothing is cut off.'
      : 'Your current subscription has no visible monthly cap.';
  }
  if (usage.warningLevel === 100) {
    return 'This month’s encrypted relay allowance is spent. The exchange in flight finishes; new hosted connections resume next month, or now over personal relays.';
  }
  if (usage.warningLevel === 0) {
    return 'Encrypted relay use is within this month’s allowance.';
  }
  return `${usage.warningLevel}% of this month’s encrypted relay allowance.`;
}

/**
 * Turn a usage read into the entitlement state `planCompanionTransports` needs,
 * so a client that has seen its allowance stops dialling a hosted relay that
 * would refuse it. The plan class is recovered from the allowance denominator:
 * the usage endpoint publishes the allowance, not the licence.
 */
export function entitlementFromRelayUsage(
  usage: RelayUsageSnapshot | null | undefined,
): CompanionEntitlementState | null {
  if (!usage) return null;
  const planClass =
    usage.allowanceBytes === null
      ? 'subscriber'
      : usage.allowanceBytes > 1_073_741_824
        ? 'lifetime'
        : 'community';
  return {
    planClass,
    acceptedCiphertextBytes: usage.acceptedCiphertextBytes,
    activeExchangeStartedAt: null,
  };
}
