import {
  COMPANION_CAPABILITIES,
  COMPANION_COMMAND_ACTIONS,
  COMPANION_ENVELOPE_KINDS,
  COMPANION_ERROR_CODES,
  COMPANION_LIMITS,
  COMPANION_PROTOCOL_RANGE,
  type CompanionCapability,
  type CompanionCommand,
  type CompanionCommandResult,
  type CompanionCommandAction,
  type CompanionEnvelope,
  type CompanionEnvelopeKind,
} from './contract';

export class CompanionProtocolError extends Error {
  constructor(
    public readonly code:
      'incompatible_protocol' | 'payload_too_large' | 'permission_denied' | 'stale_revision',
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = 'CompanionProtocolError';
  }
}

function objectRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new CompanionProtocolError('payload_too_large', `${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

function boundedString(value: unknown, label: string, maximum = 256): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maximum) {
    throw new CompanionProtocolError('payload_too_large', `${label} is invalid`);
  }
  return value;
}

function nullableBoundedString(value: unknown, label: string): string | null {
  return value === null ? null : boundedString(value, label);
}

function nonNegativeInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new CompanionProtocolError('stale_revision', `${label} must be a non-negative integer`);
  }
  return value;
}

function member<T extends string>(
  value: unknown,
  values: readonly T[],
  code: 'payload_too_large' | 'permission_denied',
  label: string,
): T {
  if (typeof value !== 'string' || !values.includes(value as T)) {
    throw new CompanionProtocolError(code, `${label} is not supported`);
  }
  return value as T;
}

function jsonBytes(value: unknown): number {
  let serialised: string;
  try {
    serialised = JSON.stringify(value);
  } catch {
    throw new CompanionProtocolError('payload_too_large', 'payload is not serialisable');
  }
  if (serialised === undefined) {
    throw new CompanionProtocolError('payload_too_large', 'payload is not serialisable');
  }
  return new TextEncoder().encode(serialised).byteLength;
}

function validateInlineText(input: unknown): void {
  const record =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : null;
  if (!record) return;
  // `text` is message.send's body; `draft` is session.handoff's carried
  // composer draft. Both are inline text crossing the wire and both get the
  // same bound — the limit is on the class of payload, not the field name.
  for (const field of ['text', 'draft'] as const) {
    const value = record[field];
    if (typeof value === 'string') {
      const bytes = new TextEncoder().encode(value).byteLength;
      if (bytes > COMPANION_LIMITS.inlineTextBytes) {
        throw new CompanionProtocolError('payload_too_large', 'inline text exceeds 256 KiB');
      }
    }
  }
}

export function decodeCompanionEnvelope(value: unknown): CompanionEnvelope {
  const record = objectRecord(value, 'envelope');
  const protocolVersion = nonNegativeInteger(record.protocolVersion, 'protocolVersion');
  if (
    protocolVersion < COMPANION_PROTOCOL_RANGE.minimum ||
    protocolVersion > COMPANION_PROTOCOL_RANGE.maximum
  ) {
    throw new CompanionProtocolError(
      'incompatible_protocol',
      `protocol version ${protocolVersion} is outside the supported range`,
    );
  }
  if (jsonBytes(value) > COMPANION_LIMITS.decryptedEnvelopeBytes) {
    throw new CompanionProtocolError('payload_too_large', 'decrypted envelope exceeds 768 KiB');
  }
  return {
    protocolVersion,
    messageId: boundedString(record.messageId, 'messageId'),
    connectionId: boundedString(record.connectionId, 'connectionId'),
    sentAt: nonNegativeInteger(record.sentAt, 'sentAt'),
    sequence: nonNegativeInteger(record.sequence, 'sequence'),
    kind: member<CompanionEnvelopeKind>(
      record.kind,
      COMPANION_ENVELOPE_KINDS,
      'payload_too_large',
      'kind',
    ),
    payload: record.payload,
  };
}

export function decodeCompanionEnvelopeBytes(bytes: Uint8Array): CompanionEnvelope {
  if (bytes.byteLength > COMPANION_LIMITS.decryptedEnvelopeBytes) {
    throw new CompanionProtocolError('payload_too_large', 'decrypted envelope exceeds 768 KiB');
  }
  let value: unknown;
  try {
    value = JSON.parse(
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes),
    ) as unknown;
  } catch {
    throw new CompanionProtocolError('payload_too_large', 'envelope JSON is invalid');
  }
  return decodeCompanionEnvelope(value);
}

/**
 * Read only the protocol version off a decrypted frame, without validating the
 * rest of it. Phase 18.7: when a frame is refused as `incompatible_protocol`,
 * the host still has to answer in a dialect the sender can read — which means
 * knowing what the sender claimed. Returns `null` when even that is unreadable.
 */
export function peekCompanionEnvelopeProtocolVersion(bytes: Uint8Array): number | null {
  if (bytes.byteLength > COMPANION_LIMITS.decryptedEnvelopeBytes) return null;
  let value: unknown;
  try {
    value = JSON.parse(
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes),
    ) as unknown;
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const version = (value as Record<string, unknown>).protocolVersion;
  return typeof version === 'number' && Number.isSafeInteger(version) && version >= 1
    ? version
    : null;
}

export function decodeCompanionCommand(value: unknown): CompanionCommand {
  const record = objectRecord(value, 'command');
  validateInlineText(record.input);
  return {
    id: boundedString(record.id, 'id'),
    deviceId: boundedString(record.deviceId, 'deviceId'),
    expectedProjectId: nullableBoundedString(record.expectedProjectId, 'expectedProjectId'),
    expectedSessionId: nullableBoundedString(record.expectedSessionId, 'expectedSessionId'),
    expectedRevision: nonNegativeInteger(record.expectedRevision, 'expectedRevision'),
    capability: member<CompanionCapability>(
      record.capability,
      COMPANION_CAPABILITIES,
      'permission_denied',
      'capability',
    ),
    action: member<CompanionCommandAction>(
      record.action,
      COMPANION_COMMAND_ACTIONS,
      'permission_denied',
      'action',
    ),
    input: record.input,
    userPresence:
      record.userPresence === 'not-required' || record.userPresence === 'verified'
        ? record.userPresence
        : (() => {
            throw new CompanionProtocolError(
              'permission_denied',
              'userPresence attestation is invalid',
            );
          })(),
    createdAt: nonNegativeInteger(record.createdAt, 'createdAt'),
  };
}

export function decodeCompanionCommandResult(value: unknown): CompanionCommandResult {
  const record = objectRecord(value, 'command result');
  const id = boundedString(record.id, 'id');
  if (record.ok === true) {
    return {
      id,
      ok: true,
      revision: nonNegativeInteger(record.revision, 'revision'),
      output: record.output,
    };
  }
  if (record.ok !== false) {
    throw new CompanionProtocolError('payload_too_large', 'command result status is invalid');
  }
  const error = objectRecord(record.error, 'command result error');
  return {
    id,
    ok: false,
    error: {
      code: member(error.code, COMPANION_ERROR_CODES, 'permission_denied', 'error.code'),
      retryable: error.retryable === true,
      ...(typeof error.retryAfterMs === 'number'
        ? { retryAfterMs: nonNegativeInteger(error.retryAfterMs, 'retryAfterMs') }
        : {}),
      ...(typeof error.minimumHostVersion === 'number'
        ? { minimumHostVersion: nonNegativeInteger(error.minimumHostVersion, 'minimumHostVersion') }
        : {}),
      ...(typeof error.minimumClientVersion === 'number'
        ? {
            minimumClientVersion: nonNegativeInteger(
              error.minimumClientVersion,
              'minimumClientVersion',
            ),
          }
        : {}),
    },
  };
}
