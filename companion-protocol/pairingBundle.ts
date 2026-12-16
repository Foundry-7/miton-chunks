import {
  COMPANION_LIMITS,
  COMPANION_PROTOCOL_RANGE,
  type CompanionPairingBundle,
  type RelayCandidate,
} from './contract';
import {
  CompanionProtocolSkewError,
  negotiateCompanionProtocol,
  pairingProtocolRange,
} from './protocolSkew';

const PAIRING_PREFIX = 'miton-pair-v1:';

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decodeBase64Url(value: string): Uint8Array {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/') + padding);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return encodeBase64Url(new Uint8Array(bytes)).slice(0, 12);
}

function canonicalPayload(bundle: Omit<CompanionPairingBundle, 'checksum'>): string {
  return JSON.stringify(bundle);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validCandidate(value: unknown): value is RelayCandidate {
  if (!isRecord(value)) return false;
  return (
    (value.transport === 'hosted-relay' ||
      value.transport === 'personal-relay' ||
      value.transport === 'self-hosted-relay') &&
    typeof value.endpoint === 'string' &&
    value.endpoint.startsWith('wss://') &&
    typeof value.serverId === 'string' &&
    value.serverId.length > 0 &&
    typeof value.priority === 'number' &&
    (value.grant === undefined || typeof value.grant === 'string') &&
    (value.refreshToken === undefined || typeof value.refreshToken === 'string')
  );
}

function decodePayload(value: unknown): Omit<CompanionPairingBundle, 'checksum'> | null {
  if (!isRecord(value)) return null;
  if (
    value.format !== 'miton-companion-pairing' ||
    typeof value.protocolMinimum !== 'number' ||
    typeof value.protocolMaximum !== 'number' ||
    typeof value.pairingId !== 'string' ||
    value.pairingId.length < 16 ||
    typeof value.hostId !== 'string' ||
    value.hostId.length === 0 ||
    typeof value.hostFingerprint !== 'string' ||
    value.hostFingerprint.length === 0 ||
    !Array.isArray(value.directCandidates) ||
    !value.directCandidates.every(
      (candidate): candidate is string =>
        typeof candidate === 'string' && candidate.startsWith('ws://'),
    ) ||
    !Array.isArray(value.relayCandidates) ||
    !value.relayCandidates.every(validCandidate) ||
    typeof value.oneTimeSecret !== 'string' ||
    decodeBase64Url(value.oneTimeSecret).byteLength !== 32 ||
    typeof value.issuedAt !== 'number' ||
    typeof value.expiresAt !== 'number' ||
    value.expiresAt - value.issuedAt !== COMPANION_LIMITS.pairingLifetimeMs ||
    typeof value.requestedDeviceName !== 'string' ||
    value.requestedDeviceName.trim().length === 0
  ) {
    return null;
  }
  return {
    format: value.format,
    protocolMinimum: value.protocolMinimum,
    protocolMaximum: value.protocolMaximum,
    pairingId: value.pairingId,
    hostId: value.hostId,
    hostFingerprint: value.hostFingerprint,
    directCandidates: value.directCandidates,
    relayCandidates: value.relayCandidates,
    oneTimeSecret: value.oneTimeSecret,
    issuedAt: value.issuedAt,
    expiresAt: value.expiresAt,
    requestedDeviceName: value.requestedDeviceName,
  };
}

export interface CreateCompanionPairingBundleOptions {
  readonly hostId: string;
  readonly hostFingerprint: string;
  readonly requestedDeviceName: string;
  readonly directCandidates: readonly string[];
  readonly relayCandidates: readonly RelayCandidate[];
  readonly pairingId?: string;
  readonly now?: number;
  readonly randomBytes?: (length: number) => Uint8Array;
}

export async function createCompanionPairingBundle(
  options: CreateCompanionPairingBundleOptions,
): Promise<{ readonly bundle: CompanionPairingBundle; readonly encoded: string }> {
  const issuedAt = options.now ?? Date.now();
  const randomBytes =
    options.randomBytes ?? ((length: number) => crypto.getRandomValues(new Uint8Array(length)));
  const payload = {
    format: 'miton-companion-pairing',
    protocolMinimum: COMPANION_PROTOCOL_RANGE.minimum,
    protocolMaximum: COMPANION_PROTOCOL_RANGE.maximum,
    pairingId: options.pairingId ?? encodeBase64Url(randomBytes(18)),
    hostId: options.hostId,
    hostFingerprint: options.hostFingerprint,
    directCandidates: [...options.directCandidates],
    relayCandidates: [...options.relayCandidates].sort((a, b) => a.priority - b.priority),
    oneTimeSecret: encodeBase64Url(randomBytes(32)),
    issuedAt,
    expiresAt: issuedAt + COMPANION_LIMITS.pairingLifetimeMs,
    requestedDeviceName: options.requestedDeviceName.trim(),
  } as const;
  const checksum = await digest(canonicalPayload(payload));
  const bundle: CompanionPairingBundle = { ...payload, checksum };
  const encoded = `${PAIRING_PREFIX}${encodeBase64Url(new TextEncoder().encode(JSON.stringify(bundle)))}`;
  return { bundle, encoded };
}

export async function decodeCompanionPairingBundle(
  encoded: string,
  now = Date.now(),
): Promise<CompanionPairingBundle> {
  if (!encoded.startsWith(PAIRING_PREFIX)) throw new Error('Pairing code format is invalid');
  let decoded: unknown;
  try {
    decoded = JSON.parse(
      new TextDecoder().decode(decodeBase64Url(encoded.slice(PAIRING_PREFIX.length))),
    ) as unknown;
  } catch {
    throw new Error('Pairing code is invalid');
  }
  if (!isRecord(decoded) || typeof decoded.checksum !== 'string') {
    throw new Error('Pairing code is invalid');
  }
  const payload = decodePayload(decoded);
  if (!payload) throw new Error('Pairing code is invalid');
  if ((await digest(canonicalPayload(payload))) !== decoded.checksum) {
    throw new Error('Pairing code checksum does not match');
  }
  // Phase 18.7: a bundle from a host on a different protocol range is not
  // "invalid" — it is a skew, and the user needs to be told which end to update.
  // Checksum first, so an unverified payload can never dictate the message.
  const negotiation = negotiateCompanionProtocol(
    pairingProtocolRange(payload),
    COMPANION_PROTOCOL_RANGE,
  );
  if (!negotiation.ok) throw new CompanionProtocolSkewError(negotiation);
  if (now > payload.expiresAt) throw new Error('Pairing code has expired');
  return { ...payload, checksum: decoded.checksum };
}
