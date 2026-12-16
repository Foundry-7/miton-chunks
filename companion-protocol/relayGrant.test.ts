import { describe, expect, it } from 'vitest';

import { signCompanionRelayGrant, verifyCompanionRelayGrant } from '../index';

describe('companion relay grants', () => {
  it('round-trips Treasury-signed claims and rejects tampering', async () => {
    const keys = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
    const privateKey = await crypto.subtle.exportKey('jwk', keys.privateKey);
    const publicKey = await crypto.subtle.exportKey('jwk', keys.publicKey);
    const claims = {
      version: 1 as const,
      grantId: 'grant-1',
      serverId: 'server-1',
      deviceId: 'device-1',
      role: 'device' as const,
      planClass: 'lifetime' as const,
      periodStartedAt: 1_000,
      periodEndsAt: 10_000,
      issuedAt: 2_000,
      expiresAt: 8_000,
    };
    const token = await signCompanionRelayGrant(claims, privateKey);
    await expect(verifyCompanionRelayGrant(token, publicKey, 4_000)).resolves.toEqual(claims);
    await expect(
      verifyCompanionRelayGrant(`${token.slice(0, -2)}xx`, publicKey, 4_000),
    ).rejects.toThrow('signature');
  });
});
