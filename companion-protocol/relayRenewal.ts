import type { RelayCandidate } from './contract';
import { fetchWithCompanionTimeout } from './fetchTimeout';

interface RenewalResponse {
  readonly grant: string;
  readonly refreshToken: string;
  readonly expiresAt: number;
  readonly planClass: 'community' | 'lifetime' | 'subscriber';
}

function decodeRenewalResponse(value: unknown): RenewalResponse {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Relay grant renewal response is invalid');
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.grant !== 'string' ||
    record.grant.length < 40 ||
    typeof record.refreshToken !== 'string' ||
    record.refreshToken.length < 40 ||
    typeof record.expiresAt !== 'number' ||
    (record.planClass !== 'community' &&
      record.planClass !== 'lifetime' &&
      record.planClass !== 'subscriber')
  ) {
    throw new Error('Relay grant renewal response is invalid');
  }
  return record as unknown as RenewalResponse;
}

function renewalEndpoint(endpoint: string): string {
  const url = new URL(endpoint);
  url.protocol = 'https:';
  url.pathname = '/v1/grants/refresh';
  url.search = '';
  url.hash = '';
  return url.toString();
}

export async function renewRelayCandidate(
  candidate: RelayCandidate,
  fetcher: typeof fetch = fetchWithCompanionTimeout,
): Promise<RelayCandidate> {
  if (!candidate.refreshToken) return candidate;
  const response = await fetcher(renewalEndpoint(candidate.endpoint), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ refreshToken: candidate.refreshToken }),
  });
  if (!response.ok) {
    throw new Error(`Relay grant renewal failed with HTTP ${response.status}`);
  }
  const renewal = decodeRenewalResponse(await response.json());
  return {
    ...candidate,
    grant: renewal.grant,
    refreshToken: renewal.refreshToken,
  };
}
