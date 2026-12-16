import { describe, expect, it } from 'vitest';

import {
  COMPANION_LIMITS,
  CompanionProtocolSkewError,
  createCompanionPairingBundle,
  decodeCompanionPairingBundle,
} from '../index';

describe('companion pairing bundle', () => {
  it('encodes a checksummed, two-minute, 256-bit single-use secret bundle', async () => {
    const created = await createCompanionPairingBundle({
      hostId: 'host-1',
      hostFingerprint: 'HST7-QP4K',
      requestedDeviceName: '  James’s iPhone  ',
      directCandidates: ['ws://192.0.2.4:7747/v1/companion/tunnel'],
      relayCandidates: [
        {
          transport: 'hosted-relay',
          endpoint: 'wss://relay.example.com/v1/tunnel/server-1',
          serverId: 'server-1',
          priority: 20,
        },
      ],
      now: 1_000,
      randomBytes: (length) => new Uint8Array(length).fill(7),
    });

    expect(created.bundle.expiresAt - created.bundle.issuedAt).toBe(
      COMPANION_LIMITS.pairingLifetimeMs,
    );
    expect(created.bundle.requestedDeviceName).toBe('James’s iPhone');
    await expect(decodeCompanionPairingBundle(created.encoded, 2_000)).resolves.toEqual(
      created.bundle,
    );
  });

  it('rejects tampering and expiry', async () => {
    const created = await createCompanionPairingBundle({
      hostId: 'host-1',
      hostFingerprint: 'HST7-QP4K',
      requestedDeviceName: 'iPad',
      directCandidates: [],
      relayCandidates: [],
      now: 1_000,
      randomBytes: (length) => new Uint8Array(length).fill(9),
    });

    await expect(
      decodeCompanionPairingBundle(`${created.encoded.slice(0, -1)}A`, 2_000),
    ).rejects.toThrow();
    await expect(
      decodeCompanionPairingBundle(created.encoded, 1_000 + COMPANION_LIMITS.pairingLifetimeMs + 1),
    ).rejects.toThrow('expired');
  });

  it('tells the user which end to update when the host advertises a disjoint range', async () => {
    const created = await createCompanionPairingBundle({
      hostId: 'host-1',
      hostFingerprint: 'HST7-QP4K',
      requestedDeviceName: 'iPhone',
      directCandidates: [],
      relayCandidates: [],
      now: 1_000,
      randomBytes: (length) => new Uint8Array(length).fill(3),
    });
    // A host from a future release: same format, higher protocol floor.
    const future = { ...created.bundle, protocolMinimum: 9, protocolMaximum: 9 };
    const { checksum: _checksum, ...payload } = future;
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify(payload)),
    );
    let binary = '';
    for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
    const rechecksummed = {
      ...payload,
      checksum: btoa(binary)
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/, '')
        .slice(0, 12),
    };
    let encodedBinary = '';
    for (const byte of new TextEncoder().encode(JSON.stringify(rechecksummed))) {
      encodedBinary += String.fromCharCode(byte);
    }
    const encoded = `miton-pair-v1:${btoa(encodedBinary)
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '')}`;

    const failure = await decodeCompanionPairingBundle(encoded, 2_000).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(CompanionProtocolSkewError);
    expect((failure as CompanionProtocolSkewError).outdated).toBe('client');
    expect((failure as CompanionProtocolSkewError).protocolError.minimumClientVersion).toBe(9);
  });

  it('refuses a tampered protocol range before it can dictate an upgrade message', async () => {
    const created = await createCompanionPairingBundle({
      hostId: 'host-1',
      hostFingerprint: 'HST7-QP4K',
      requestedDeviceName: 'iPhone',
      directCandidates: [],
      relayCandidates: [],
      now: 1_000,
      randomBytes: (length) => new Uint8Array(length).fill(5),
    });
    const decoded = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(
          atob(
            created.encoded
              .slice('miton-pair-v1:'.length)
              .replaceAll('-', '+')
              .replaceAll('_', '/'),
          ),
          (character) => character.charCodeAt(0),
        ),
      ),
    ) as Record<string, unknown>;
    // Same checksum, swapped range: the checksum must catch it first.
    const tampered = JSON.stringify({ ...decoded, protocolMinimum: 9, protocolMaximum: 9 });
    let binary = '';
    for (const byte of new TextEncoder().encode(tampered)) binary += String.fromCharCode(byte);
    const encoded = `miton-pair-v1:${btoa(binary)
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '')}`;
    await expect(decodeCompanionPairingBundle(encoded, 2_000)).rejects.toThrow('checksum');
  });
});
