import { describe, expect, it } from 'vitest';

import type { RelayUsageSnapshot } from './contract';
import {
  decodeHostedRelayUsage,
  entitlementFromRelayUsage,
  hostedRelayUsageUrl,
  relayUsageDescription,
} from './hostedUsage';

const GIB = 1_073_741_824;

const usage: RelayUsageSnapshot = {
  acceptedCiphertextBytes: 100,
  allowanceBytes: GIB,
  warningLevel: 0,
  periodStartedAt: 1,
  periodEndsAt: 2,
  manualReview: false,
};

describe('hosted relay usage', () => {
  it('reads usage over HTTPS on the relay origin, discarding socket query state', () => {
    expect(
      hostedRelayUsageUrl({
        transport: 'hosted-relay',
        endpoint: 'wss://relay.example.com/v1/rendezvous/s?role=device&deviceId=pair:x',
        serverId: 'server/one',
        grant: 'g',
      }),
    ).toBe('https://relay.example.com/v1/usage/server%2Fone');
  });

  it('refuses a malformed usage response rather than guessing an allowance', () => {
    expect(() => decodeHostedRelayUsage({ ...usage, warningLevel: 55 })).toThrow(/invalid/i);
    expect(() => decodeHostedRelayUsage(null)).toThrow(/invalid/i);
    expect(decodeHostedRelayUsage({ ...usage, allowanceBytes: null })).toBeTruthy();
  });

  it('describes an uncapped subscriber without inventing a cutoff', () => {
    const subscriber = { ...usage, allowanceBytes: null, manualReview: true };
    expect(relayUsageDescription(subscriber)).toMatch(/manual review/i);
    expect(relayUsageDescription(subscriber)).toMatch(/nothing is cut off/i);
    expect(relayUsageDescription(subscriber)).not.toMatch(/blocked|suspended|will be cut/i);
  });

  it('recovers the plan class from the allowance denominator', () => {
    expect(entitlementFromRelayUsage(usage)?.planClass).toBe('community');
    expect(entitlementFromRelayUsage({ ...usage, allowanceBytes: 10 * GIB })?.planClass).toBe(
      'lifetime',
    );
    expect(entitlementFromRelayUsage({ ...usage, allowanceBytes: null })?.planClass).toBe(
      'subscriber',
    );
    expect(entitlementFromRelayUsage(null)).toBeNull();
  });

  it('never claims an exchange is in flight it has not observed', () => {
    expect(entitlementFromRelayUsage(usage)?.activeExchangeStartedAt).toBeNull();
  });
});
