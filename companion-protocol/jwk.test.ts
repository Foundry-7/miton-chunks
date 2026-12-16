import { describe, expect, it } from 'vitest';

import { normaliseEd25519Jwk } from './jwk';

const base = { kty: 'OKP', crv: 'Ed25519', x: 'public-part', key_ops: ['verify'] } as JsonWebKey;

describe('normaliseEd25519Jwk', () => {
  it('drops the alg workerd refuses while keeping the key material', () => {
    expect(normaliseEd25519Jwk({ ...base, alg: 'Ed25519' })).toEqual(base);
  });

  it('leaves a conforming key untouched', () => {
    const conforming = { ...base, alg: 'EdDSA' };
    expect(normaliseEd25519Jwk(conforming)).toBe(conforming);
    expect(normaliseEd25519Jwk(base)).toBe(base);
  });

  it('refuses a key that is not Ed25519', () => {
    expect(() => normaliseEd25519Jwk({ kty: 'EC', crv: 'P-256' })).toThrow('Ed25519 OKP');
  });

  it('round-trips a real generated key through import', async () => {
    const keys = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
    if (!('publicKey' in keys)) throw new Error('Expected an Ed25519 key pair');
    const exported = await crypto.subtle.exportKey('jwk', keys.publicKey);
    if (exported instanceof ArrayBuffer) throw new Error('Expected a JWK export');
    const imported = await crypto.subtle.importKey(
      'jwk',
      normaliseEd25519Jwk({ ...exported, alg: 'Ed25519' }),
      { name: 'Ed25519' },
      false,
      ['verify'],
    );
    expect(imported.type).toBe('public');
  });
});
