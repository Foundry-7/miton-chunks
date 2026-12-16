import { describe, expect, it, vi } from 'vitest';

import {
  COMPANION_LIMITS,
  COMPANION_NOISE_SUITE,
  CompanionFrameDecoder,
  CompanionIdempotencyCache,
  CompanionPairingChallenge,
  CompanionReplayWindow,
  createCompanionNoise,
  decodeCompanionCommand,
  decodeCompanionEnvelope,
  encodeCompanionFrame,
  evaluateRelayEntitlement,
} from '../index';

const command = {
  id: 'command-1',
  deviceId: 'device-1',
  expectedProjectId: 'project-1',
  expectedSessionId: 'session-1',
  expectedRevision: 4,
  capability: 'conversation.send',
  action: 'message.send',
  input: { text: 'Hello' },
  userPresence: 'verified',
  createdAt: 100,
};

describe('companion wire validation', () => {
  it('decodes a valid envelope and command without trusting unknown input', () => {
    expect(
      decodeCompanionEnvelope({
        protocolVersion: 1,
        messageId: 'message-1',
        connectionId: 'connection-1',
        sentAt: 100,
        sequence: 1,
        kind: 'command',
        payload: command,
      }),
    ).toMatchObject({ kind: 'command', sequence: 1 });
    expect(decodeCompanionCommand(command)).toEqual(command);
  });

  it('rejects protocol skew, invalid capabilities and oversized inline text', () => {
    expect(() =>
      decodeCompanionEnvelope({
        protocolVersion: 3,
        messageId: 'message-1',
        connectionId: 'connection-1',
        sentAt: 100,
        sequence: 1,
        kind: 'ping',
        payload: null,
      }),
    ).toThrow('incompatible_protocol');
    expect(() => decodeCompanionCommand({ ...command, capability: 'filesystem.write' })).toThrow(
      'permission_denied',
    );
    expect(() =>
      decodeCompanionCommand({
        ...command,
        input: { text: 'x'.repeat(COMPANION_LIMITS.inlineTextBytes + 1) },
      }),
    ).toThrow('payload_too_large');
  });
});

describe('companion framing', () => {
  it('decodes fragmented and coalesced length-prefixed frames', () => {
    const first = encodeCompanionFrame(new Uint8Array([1, 2, 3]));
    const second = encodeCompanionFrame(new Uint8Array([4, 5]));
    const joined = new Uint8Array(first.length + second.length);
    joined.set(first);
    joined.set(second, first.length);
    const decoder = new CompanionFrameDecoder();

    expect(decoder.push(joined.slice(0, 5))).toEqual([]);
    expect(decoder.push(joined.slice(5))).toEqual([
      new Uint8Array([1, 2, 3]),
      new Uint8Array([4, 5]),
    ]);
  });

  it('rejects an oversized declared frame before accepting its body', () => {
    const header = new Uint8Array(4);
    new DataView(header.buffer).setUint32(0, COMPANION_LIMITS.encryptedFrameBytes + 1);
    expect(() => new CompanionFrameDecoder().push(header)).toThrow('payload_too_large');
  });
});

describe('companion ordering and idempotency', () => {
  it('accepts new sequence values, identifies duplicates and rejects stale replay', () => {
    const replay = new CompanionReplayWindow(4);
    expect(replay.observe(10)).toBe('accepted');
    expect(replay.observe(12)).toBe('accepted');
    expect(replay.observe(11)).toBe('accepted');
    expect(replay.observe(11)).toBe('duplicate');
    expect(replay.observe(7)).toBe('stale');
  });

  it('returns a cached result once and expires it deterministically', () => {
    const cache = new CompanionIdempotencyCache<string>({ ttlMs: 100, capacity: 2 });
    cache.set('a', 'first', 0);
    expect(cache.get('a', 99)).toBe('first');
    expect(cache.get('a', 100)).toBeUndefined();
    cache.set('a', 'first', 101);
    cache.set('b', 'second', 102);
    cache.set('c', 'third', 103);
    expect(cache.get('a', 103)).toBeUndefined();
  });
});

describe('companion hosted entitlement', () => {
  it('applies Community, Lifetime and subscriber allowance semantics', () => {
    expect(evaluateRelayEntitlement('community', 0, null, 0)).toMatchObject({
      allowanceBytes: 1_073_741_824,
      warningLevel: 0,
      acceptsNewExchange: true,
    });
    expect(evaluateRelayEntitlement('lifetime', 9_663_676_416, null, 0)).toMatchObject({
      allowanceBytes: 10_737_418_240,
      warningLevel: 90,
      acceptsNewExchange: true,
    });
    expect(evaluateRelayEntitlement('subscriber', 268_435_456_000, null, 0)).toMatchObject({
      allowanceBytes: null,
      manualReview: true,
      acceptsNewExchange: true,
    });
  });

  it('blocks new capped exchanges at 100% while allowing one active hour', () => {
    const allowance = 1_073_741_824;
    expect(evaluateRelayEntitlement('community', allowance, null, 5_000)).toMatchObject({
      warningLevel: 100,
      acceptsNewExchange: false,
      acceptsFrame: false,
    });
    expect(evaluateRelayEntitlement('community', allowance, 1_000, 3_600_999)).toMatchObject({
      acceptsNewExchange: false,
      acceptsFrame: true,
    });
    expect(evaluateRelayEntitlement('community', allowance, 1_000, 3_601_000)).toMatchObject({
      acceptsFrame: false,
    });
  });
});

describe('companion pairing and Noise', () => {
  it('expires pairing challenges and permanently closes after five bad attempts', () => {
    const challenge = new CompanionPairingChallenge({
      secret: new Uint8Array(32).fill(7),
      createdAt: 1_000,
    });
    expect(challenge.verify(challenge.code, 120_999)).toBe('verified');
    expect(challenge.verify(challenge.code, 120_999)).toBe('locked');
    const expired = new CompanionPairingChallenge({
      secret: new Uint8Array(32).fill(9),
      createdAt: 1_000,
    });
    expect(expired.verify(expired.code, 121_000)).toBe('expired');

    const locked = new CompanionPairingChallenge({
      secret: new Uint8Array(32).fill(8),
      createdAt: 1_000,
    });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect(locked.verify('000000000000', 1_001)).toBe('rejected');
    }
    expect(locked.verify('000000000000', 1_001)).toBe('locked');
    expect(locked.verify(locked.code, 1_001)).toBe('locked');
  });

  it('uses the maintained XX/25519/ChaChaPoly/SHA256 implementation', () => {
    expect(COMPANION_NOISE_SUITE).toBe('Noise_XX_25519_ChaChaPoly_SHA256');
    const factory = createCompanionNoise(new Uint8Array(32).fill(3));
    expect(factory).toEqual(expect.any(Function));
    expect(vi.isMockFunction(factory)).toBe(false);
  });
});
