import { noise } from '@chainsafe/libp2p-noise';

import { COMPANION_PROTOCOL_ID } from './contract';

export const COMPANION_NOISE_SUITE = 'Noise_XX_25519_ChaChaPoly_SHA256' as const;

const BASE_PROLOGUE = new TextEncoder().encode(`${COMPANION_PROTOCOL_ID}/1`);

/**
 * Returns ChainSafe's maintained libp2p Noise XX encrypter factory with a
 * Miton-specific prologue. The caller supplies a Vault-resident X25519 seed;
 * omitting it creates an ephemeral seed inside the maintained implementation.
 */
export function createCompanionNoise(
  staticNoiseKey?: Uint8Array,
  pairingSecret?: Uint8Array,
): ReturnType<typeof noise> {
  if (staticNoiseKey !== undefined && staticNoiseKey.byteLength !== 32) {
    throw new Error('Noise static key must contain exactly 32 bytes');
  }
  if (pairingSecret !== undefined && pairingSecret.byteLength !== 32) {
    throw new Error('Noise pairing secret must contain exactly 32 bytes');
  }
  const prologueBytes =
    pairingSecret === undefined
      ? BASE_PROLOGUE
      : (() => {
          const joined = new Uint8Array(BASE_PROLOGUE.byteLength + pairingSecret.byteLength);
          joined.set(BASE_PROLOGUE);
          joined.set(pairingSecret, BASE_PROLOGUE.byteLength);
          return joined;
        })();
  return noise({
    staticNoiseKey,
    prologueBytes,
  });
}
