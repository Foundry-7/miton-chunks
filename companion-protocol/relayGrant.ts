import type { CompanionRelayGrantClaims } from './contract';
import { normaliseEd25519Jwk } from './jwk';

const HEADER = Object.freeze({ alg: 'EdDSA', typ: 'MITON-RELAY-GRANT', v: 1 });

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decodeBase64Url(value: string): Uint8Array {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/') + padding), (part) =>
    part.charCodeAt(0),
  );
}

function arrayBuffer(value: Uint8Array): ArrayBuffer {
  return value.slice().buffer;
}

function encodedJson(value: unknown): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

function decodeClaims(value: string): CompanionRelayGrantClaims {
  const parsed = JSON.parse(new TextDecoder().decode(decodeBase64Url(value))) as unknown;
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Relay grant claims are invalid');
  }
  const claims = parsed as Record<string, unknown>;
  if (
    claims.version !== 1 ||
    typeof claims.grantId !== 'string' ||
    typeof claims.serverId !== 'string' ||
    typeof claims.deviceId !== 'string' ||
    (claims.role !== 'host' && claims.role !== 'device') ||
    (claims.planClass !== 'community' &&
      claims.planClass !== 'lifetime' &&
      claims.planClass !== 'subscriber') ||
    typeof claims.periodStartedAt !== 'number' ||
    typeof claims.periodEndsAt !== 'number' ||
    typeof claims.issuedAt !== 'number' ||
    typeof claims.expiresAt !== 'number'
  ) {
    throw new Error('Relay grant claims are invalid');
  }
  return claims as unknown as CompanionRelayGrantClaims;
}

export async function signCompanionRelayGrant(
  claims: CompanionRelayGrantClaims,
  privateKey: JsonWebKey,
): Promise<string> {
  const header = encodedJson(HEADER);
  const payload = encodedJson(claims);
  const signingInput = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    'jwk',
    normaliseEd25519Jwk(privateKey),
    { name: 'Ed25519' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'Ed25519',
    key,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${base64Url(new Uint8Array(signature))}`;
}

export async function verifyCompanionRelayGrant(
  token: string,
  publicKey: JsonWebKey,
  now = Date.now(),
): Promise<CompanionRelayGrantClaims> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Relay grant format is invalid');
  const [header, payload, signature] = parts;
  if (!header || !payload || !signature) throw new Error('Relay grant format is invalid');
  const decodedHeader = JSON.parse(new TextDecoder().decode(decodeBase64Url(header))) as Record<
    string,
    unknown
  >;
  if (
    decodedHeader.alg !== HEADER.alg ||
    decodedHeader.typ !== HEADER.typ ||
    decodedHeader.v !== HEADER.v
  ) {
    throw new Error('Relay grant header is invalid');
  }
  const key = await crypto.subtle.importKey(
    'jwk',
    normaliseEd25519Jwk(publicKey),
    { name: 'Ed25519' },
    false,
    ['verify'],
  );
  const valid = await crypto.subtle.verify(
    'Ed25519',
    key,
    arrayBuffer(decodeBase64Url(signature)),
    new TextEncoder().encode(`${header}.${payload}`),
  );
  if (!valid) throw new Error('Relay grant signature is invalid');
  const claims = decodeClaims(payload);
  if (now < claims.issuedAt - 300_000 || now > claims.expiresAt + 300_000) {
    throw new Error('Relay grant has expired');
  }
  return claims;
}
