import { describe, expect, it } from 'vitest';

import {
  decodeCompanionRelayUsageControl,
  encodeCompanionRelayUsageControl,
  type CompanionRelayUsageControl,
} from './relayUsage';

const control: CompanionRelayUsageControl = {
  type: 'relay.usage',
  serverId: 'server-usage',
  acceptedCiphertextBytes: 966_367_641,
  allowanceBytes: 1_073_741_824,
  warningLevel: 90,
  periodStartedAt: 1,
  periodEndsAt: 2,
  manualReview: false,
  exhausted: false,
  graceEndsAt: null,
};

describe('companion relay usage control frame', () => {
  it('round-trips the counters the host needs to warn at 70/90/100', () => {
    expect(
      decodeCompanionRelayUsageControl(JSON.parse(encodeCompanionRelayUsageControl(control))),
    ).toEqual(control);
  });

  it('carries the exhaustion grace deadline for an in-flight exchange', () => {
    const exhausted = {
      ...control,
      warningLevel: 100,
      exhausted: true,
      graceEndsAt: 3_600_000,
    } satisfies CompanionRelayUsageControl;
    expect(decodeCompanionRelayUsageControl(exhausted)).toEqual(exhausted);
  });

  it('returns null for other host control frames instead of throwing', () => {
    expect(decodeCompanionRelayUsageControl({ type: 'peer.open', connectionId: 'a' })).toBeNull();
    expect(decodeCompanionRelayUsageControl(null)).toBeNull();
    expect(decodeCompanionRelayUsageControl([control])).toBeNull();
  });

  it('rejects an out-of-contract warning level or a missing review flag', () => {
    expect(decodeCompanionRelayUsageControl({ ...control, warningLevel: 55 })).toBeNull();
    const { manualReview: _manualReview, ...withoutReview } = control;
    expect(decodeCompanionRelayUsageControl(withoutReview)).toBeNull();
  });

  it('rejects a non-finite counter', () => {
    expect(
      decodeCompanionRelayUsageControl({ ...control, acceptedCiphertextBytes: Number.NaN }),
    ).toBeNull();
    expect(decodeCompanionRelayUsageControl({ ...control, allowanceBytes: 0 })).toBeNull();
  });
});
