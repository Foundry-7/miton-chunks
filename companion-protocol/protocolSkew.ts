import {
  COMPANION_PROTOCOL_RANGE,
  type CompanionError,
  type CompanionProtocolRange,
} from './contract';

/**
 * Phase 18.7 — protocol skew and the store-upgrade window.
 *
 * A host and a client are shipped through different channels and update on
 * different clocks: the desktop updates itself, an App Store or Play build lands
 * whenever the user allows it, and an installed PWA updates on its own service
 * worker cycle. So the two ends will disagree about the protocol range, and the
 * disagreement must produce an actionable instruction naming *which* side is
 * behind — not a silent refusal.
 *
 * `CompanionError.minimumHostVersion` / `minimumClientVersion` existed in the
 * contract from 18.0 and nothing had ever populated them. This does.
 */

export interface CompanionProtocolNegotiationSuccess {
  readonly ok: true;
  /** Highest version both ends implement. Both must send exactly this. */
  readonly version: number;
}

export interface CompanionProtocolNegotiationFailure {
  readonly ok: false;
  readonly outdated: 'client' | 'host';
  readonly error: CompanionError;
}

export type CompanionProtocolNegotiation =
  CompanionProtocolNegotiationSuccess | CompanionProtocolNegotiationFailure;

function isValidRange(range: CompanionProtocolRange): boolean {
  return (
    Number.isSafeInteger(range.minimum) &&
    Number.isSafeInteger(range.maximum) &&
    range.minimum >= 1 &&
    range.maximum >= range.minimum
  );
}

/**
 * Highest common version, or the side that has to update. An invalid range is
 * treated as an outdated *client*: a host range is generated from this constant,
 * so a malformed one arrived over the wire.
 */
export function negotiateCompanionProtocol(
  host: CompanionProtocolRange,
  client: CompanionProtocolRange,
): CompanionProtocolNegotiation {
  if (!isValidRange(host) || !isValidRange(client)) {
    return {
      ok: false,
      outdated: 'client',
      error: {
        code: 'incompatible_protocol',
        retryable: false,
        minimumClientVersion: isValidRange(host) ? host.minimum : COMPANION_PROTOCOL_RANGE.minimum,
      },
    };
  }
  const shared = Math.min(host.maximum, client.maximum);
  if (shared >= Math.max(host.minimum, client.minimum)) {
    return { ok: true, version: shared };
  }
  // Disjoint. Whoever's ceiling is below the other's floor is the old one.
  if (client.maximum < host.minimum) {
    return {
      ok: false,
      outdated: 'client',
      error: {
        code: 'incompatible_protocol',
        retryable: false,
        minimumClientVersion: host.minimum,
      },
    };
  }
  return {
    ok: false,
    outdated: 'host',
    error: { code: 'incompatible_protocol', retryable: false, minimumHostVersion: client.minimum },
  };
}

/** The range a pairing bundle advertises, in the shape negotiation wants. */
export function pairingProtocolRange(bundle: {
  readonly protocolMinimum: number;
  readonly protocolMaximum: number;
}): CompanionProtocolRange {
  return { minimum: bundle.protocolMinimum, maximum: bundle.protocolMaximum };
}

/**
 * The one place the "update which end?" sentence is written. Every surface shows
 * this so support can recognise the message a user reports verbatim.
 */
export function companionProtocolSkewMessage(failure: CompanionProtocolNegotiationFailure): string {
  return failure.outdated === 'client'
    ? 'This Miton app is too old to connect to that computer. Update the app from your app store, then pair again.'
    : 'Miton on that computer is too old to connect to this app. Update Miton on the computer, then pair again.';
}

export class CompanionProtocolSkewError extends Error {
  readonly code = 'incompatible_protocol' as const;
  readonly outdated: 'client' | 'host';
  readonly protocolError: CompanionError;

  constructor(failure: CompanionProtocolNegotiationFailure) {
    super(companionProtocolSkewMessage(failure));
    this.name = 'CompanionProtocolSkewError';
    this.outdated = failure.outdated;
    this.protocolError = failure.error;
  }
}
