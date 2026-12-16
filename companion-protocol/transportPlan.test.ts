import { describe, expect, it } from 'vitest';

import { COMPANION_PLATFORMS, type CompanionPlatform, type RelayCandidate } from './contract';
import {
  companionTransportExclusionCopy,
  companionTransportLabel,
  planCompanionTransports,
  platformSupportsDirectTransport,
  type CompanionEntitlementState,
} from './transportPlan';

const GIB = 1_073_741_824;

const hosted: RelayCandidate = {
  transport: 'hosted-relay',
  endpoint: 'wss://relay.example.com/v1/rendezvous/hosted',
  serverId: 'hosted',
  priority: 10,
  grant: 'hosted-grant',
  refreshToken: 'hosted-refresh',
};
const personal: RelayCandidate = {
  transport: 'personal-relay',
  endpoint: 'wss://personal.workers.dev/v1/rendezvous/personal',
  serverId: 'personal',
  priority: 20,
  grant: 'personal-grant',
};
const selfHosted: RelayCandidate = {
  transport: 'self-hosted-relay',
  endpoint: 'wss://relay.example/v1/rendezvous/self',
  serverId: 'self',
  priority: 30,
};

const direct = ['ws://192.168.1.10:7747/v1/companion/tunnel'];
const allRelays = [hosted, personal, selfHosted];

function entitlement(
  planClass: CompanionEntitlementState['planClass'],
  acceptedCiphertextBytes: number,
  activeExchangeStartedAt: number | null = null,
): CompanionEntitlementState {
  return { planClass, acceptedCiphertextBytes, activeExchangeStartedAt };
}

function transports(platform: CompanionPlatform, state?: CompanionEntitlementState) {
  return planCompanionTransports({
    platform,
    directCandidates: direct,
    relayCandidates: allRelays,
    entitlement: state ?? null,
    now: 1_000_000,
  }).attempts.map((attempt) => attempt.transport);
}

describe('companion transport plan — device matrix', () => {
  it('offers direct before every relay on each native and desktop platform', () => {
    for (const platform of COMPANION_PLATFORMS) {
      if (platform === 'pwa') continue;
      expect(transports(platform)).toEqual([
        'direct',
        'hosted-relay',
        'personal-relay',
        'self-hosted-relay',
      ]);
    }
  });

  it('never admits direct LAN in a browser and says why', () => {
    expect(platformSupportsDirectTransport('pwa')).toBe(false);
    const plan = planCompanionTransports({
      platform: 'pwa',
      directCandidates: direct,
      relayCandidates: allRelays,
    });
    expect(plan.attempts.map((attempt) => attempt.transport)).toEqual([
      'hosted-relay',
      'personal-relay',
      'self-hosted-relay',
    ]);
    expect(plan.excluded).toEqual([
      { transport: 'direct', serverId: null, reason: 'platform-unsupported' },
    ]);
    expect(companionTransportExclusionCopy(plan.excluded[0])).toMatch(
      /not available in this browser/i,
    );
  });

  it('carries the grant and refresh token of the candidate it plans to dial', () => {
    const [first] = planCompanionTransports({
      platform: 'ios',
      relayCandidates: [hosted],
    }).attempts;
    expect(first).toEqual({
      transport: 'hosted-relay',
      endpoint: hosted.endpoint,
      serverId: 'hosted',
      priority: 10,
      grant: 'hosted-grant',
      refreshToken: 'hosted-refresh',
    });
  });

  it('omits a grant field the candidate does not have rather than sending undefined', () => {
    const [first] = planCompanionTransports({
      platform: 'android',
      relayCandidates: [selfHosted],
    }).attempts;
    expect(Object.hasOwn(first, 'grant')).toBe(false);
    expect(Object.hasOwn(first, 'refreshToken')).toBe(false);
  });
});

describe('companion transport plan — preference ordering', () => {
  it('honours a stored server preference, then falls back to priority', () => {
    const plan = planCompanionTransports({
      platform: 'pwa',
      relayCandidates: allRelays,
      preference: { serverId: 'personal', transport: 'personal-relay' },
    });
    expect(plan.attempts.map((attempt) => attempt.serverId)).toEqual([
      'personal',
      'hosted',
      'self',
    ]);
  });

  it('honours a transport-only preference when no server was pinned', () => {
    const plan = planCompanionTransports({
      platform: 'pwa',
      relayCandidates: allRelays,
      preference: { serverId: null, transport: 'self-hosted-relay' },
    });
    expect(plan.attempts.map((attempt) => attempt.serverId)).toEqual([
      'self',
      'hosted',
      'personal',
    ]);
  });

  it('ignores a preference that matches nothing instead of emptying the plan', () => {
    const plan = planCompanionTransports({
      platform: 'pwa',
      relayCandidates: allRelays,
      preference: { serverId: 'retired', transport: null },
    });
    expect(plan.attempts.map((attempt) => attempt.serverId)).toEqual([
      'hosted',
      'personal',
      'self',
    ]);
  });
});

describe('companion transport plan — entitlement matrix', () => {
  const cases: readonly {
    readonly label: string;
    readonly state: CompanionEntitlementState;
    readonly hostedOffered: boolean;
  }[] = [
    { label: 'community at 0%', state: entitlement('community', 0), hostedOffered: true },
    {
      label: 'community at 70%',
      state: entitlement('community', Math.ceil(0.7 * GIB)),
      hostedOffered: true,
    },
    {
      label: 'community at 90%',
      state: entitlement('community', Math.ceil(0.9 * GIB)),
      hostedOffered: true,
    },
    { label: 'community at 100%', state: entitlement('community', GIB), hostedOffered: false },
    { label: 'lifetime at 0%', state: entitlement('lifetime', 0), hostedOffered: true },
    {
      label: 'lifetime at 90%',
      state: entitlement('lifetime', Math.ceil(9 * GIB)),
      hostedOffered: true,
    },
    { label: 'lifetime at 100%', state: entitlement('lifetime', 10 * GIB), hostedOffered: false },
    {
      label: 'subscriber at 249 GiB',
      state: entitlement('subscriber', 249 * GIB),
      hostedOffered: true,
    },
    {
      label: 'subscriber at 250 GiB',
      state: entitlement('subscriber', 250 * GIB),
      hostedOffered: true,
    },
    {
      label: 'subscriber at 300 GiB',
      state: entitlement('subscriber', 300 * GIB),
      hostedOffered: true,
    },
  ];

  for (const testCase of cases) {
    it(`${testCase.hostedOffered ? 'offers' : 'withholds'} the hosted relay for ${testCase.label}`, () => {
      const planned = transports('ios', testCase.state);
      expect(planned.includes('hosted-relay')).toBe(testCase.hostedOffered);
      // The user's own capacity is never subtracted by a Miton allowance.
      expect(planned).toContain('personal-relay');
      expect(planned).toContain('self-hosted-relay');
      expect(planned[0]).toBe('direct');
    });
  }

  it('keeps an in-flight exchange dialling inside the one-hour grace', () => {
    const started = 1_000_000 - 60_000;
    const plan = planCompanionTransports({
      platform: 'android',
      relayCandidates: [hosted],
      entitlement: entitlement('community', GIB, started),
      now: 1_000_000,
    });
    // Grace covers frames on the exchange already open, not a *new* dial-out.
    expect(plan.attempts).toHaveLength(0);
    expect(plan.blocked).toEqual({ code: 'hosted_allowance_exhausted', retryable: false });
  });

  it('subtracts nothing when the allowance is not known yet', () => {
    expect(transports('ios')).toContain('hosted-relay');
    expect(transports('pwa', undefined)).not.toContain('direct');
  });
});

describe('companion transport plan — nothing reachable', () => {
  it('reports an exhausted allowance when that is the only thing removed', () => {
    const plan = planCompanionTransports({
      platform: 'pwa',
      relayCandidates: [hosted],
      entitlement: entitlement('community', 2 * GIB),
      now: 1_000_000,
    });
    expect(plan.attempts).toEqual([]);
    expect(plan.blocked).toEqual({ code: 'hosted_allowance_exhausted', retryable: false });
    expect(companionTransportExclusionCopy(plan.excluded[0])).toMatch(/allowance period resets/i);
  });

  it('reports a retryable transport failure when a browser has only direct candidates', () => {
    const plan = planCompanionTransports({ platform: 'pwa', directCandidates: direct });
    expect(plan.attempts).toEqual([]);
    expect(plan.blocked).toEqual({ code: 'transport_unavailable', retryable: true });
  });

  it('reports a retryable transport failure when the pairing code carries nothing at all', () => {
    const plan = planCompanionTransports({ platform: 'ios' });
    expect(plan.attempts).toEqual([]);
    expect(plan.excluded).toEqual([]);
    expect(plan.blocked).toEqual({ code: 'transport_unavailable', retryable: true });
  });

  it('leaves `blocked` unset whenever there is something to dial', () => {
    expect(
      planCompanionTransports({ platform: 'ios', directCandidates: direct }).blocked,
    ).toBeNull();
  });
});

describe('companion transport labels', () => {
  it('names every transport in product language, with no Greek programme names', () => {
    const labels = [
      companionTransportLabel('direct'),
      companionTransportLabel('lan-direct'),
      companionTransportLabel('hosted-relay'),
      companionTransportLabel('personal-relay'),
      companionTransportLabel('self-hosted-relay'),
    ];
    expect(labels).toEqual([
      'Direct on this network',
      'Direct to another computer',
      'Miton hosted relay',
      'Personal Cloudflare relay',
      'Self-hosted relay',
    ]);
    expect(labels.join(' ')).not.toMatch(/Pheme|Iris/);
  });
});
