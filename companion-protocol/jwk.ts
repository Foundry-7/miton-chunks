/**
 * Ed25519 JWKs cross runtimes, and the runtimes disagree about one field.
 *
 * Node's WebCrypto exports an Ed25519 key with `alg: "Ed25519"`. workerd rejects
 * that on import — `JSON Web Key Algorithm parameter "alg" ("Ed25519") does not
 * match requested Ed25519 curve` — because RFC 8037 names the signing algorithm
 * `EdDSA`. A key generated on a developer's machine therefore imports locally
 * and throws inside a deployed Worker, which is exactly the failure that stopped
 * every hosted grant issuance until it was caught by a deployed drill.
 *
 * `alg` is optional in a JWK, so dropping a non-conforming value is the portable
 * repair: the key material and `crv` already say what the algorithm is.
 */
export function normaliseEd25519Jwk(jwk: JsonWebKey): JsonWebKey {
  if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519') {
    throw new Error('Expected an Ed25519 OKP JSON Web Key');
  }
  if (jwk.alg === undefined || jwk.alg === 'EdDSA') return jwk;
  const { alg: _alg, ...rest } = jwk;
  return rest;
}
