import { describe, expect, it } from 'vitest';

import { COMPANION_PROTOCOL_RANGE } from './contract';
import {
  CompanionProtocolSkewError,
  companionProtocolSkewMessage,
  negotiateCompanionProtocol,
  pairingProtocolRange,
  type CompanionProtocolNegotiationFailure,
} from './protocolSkew';

describe('companion protocol negotiation', () => {
  it('agrees on the highest version both ends implement', () => {
    expect(
      negotiateCompanionProtocol({ minimum: 1, maximum: 3 }, { minimum: 1, maximum: 2 }),
    ).toEqual({ ok: true, version: 2 });
    expect(
      negotiateCompanionProtocol({ minimum: 2, maximum: 4 }, { minimum: 1, maximum: 4 }),
    ).toEqual({ ok: true, version: 4 });
  });

  it('agrees with itself for the shipped range', () => {
    expect(negotiateCompanionProtocol(COMPANION_PROTOCOL_RANGE, COMPANION_PROTOCOL_RANGE)).toEqual({
      ok: true,
      version: COMPANION_PROTOCOL_RANGE.maximum,
    });
  });

  it('names the store build as the side to update when the client is behind', () => {
    const result = negotiateCompanionProtocol(
      { minimum: 3, maximum: 4 },
      { minimum: 1, maximum: 2 },
    );
    expect(result).toEqual({
      ok: false,
      outdated: 'client',
      error: { code: 'incompatible_protocol', retryable: false, minimumClientVersion: 3 },
    });
    expect(companionProtocolSkewMessage(result as CompanionProtocolNegotiationFailure)).toMatch(
      /update the app from your app store/i,
    );
  });

  it('names the desktop as the side to update when the host is behind', () => {
    const result = negotiateCompanionProtocol(
      { minimum: 1, maximum: 1 },
      { minimum: 2, maximum: 3 },
    );
    expect(result).toEqual({
      ok: false,
      outdated: 'host',
      error: { code: 'incompatible_protocol', retryable: false, minimumHostVersion: 2 },
    });
    expect(companionProtocolSkewMessage(result as CompanionProtocolNegotiationFailure)).toMatch(
      /update miton on the computer/i,
    );
  });

  it('treats a malformed advertised range as an outdated client rather than crashing', () => {
    for (const range of [
      { minimum: 0, maximum: 0 },
      { minimum: 4, maximum: 2 },
      { minimum: 1.5, maximum: 2 },
      { minimum: Number.NaN, maximum: 2 },
    ]) {
      const result = negotiateCompanionProtocol(COMPANION_PROTOCOL_RANGE, range);
      expect(result.ok).toBe(false);
      expect((result as CompanionProtocolNegotiationFailure).outdated).toBe('client');
      expect((result as CompanionProtocolNegotiationFailure).error.minimumClientVersion).toBe(
        COMPANION_PROTOCOL_RANGE.minimum,
      );
    }
  });

  it('reads the range straight off a pairing bundle', () => {
    expect(pairingProtocolRange({ protocolMinimum: 2, protocolMaximum: 5 })).toEqual({
      minimum: 2,
      maximum: 5,
    });
  });

  it('throws an error carrying the actionable side and the contract error', () => {
    const failure = negotiateCompanionProtocol(
      { minimum: 9, maximum: 9 },
      COMPANION_PROTOCOL_RANGE,
    ) as CompanionProtocolNegotiationFailure;
    const error = new CompanionProtocolSkewError(failure);
    expect(error).toBeInstanceOf(Error);
    expect(error.outdated).toBe('client');
    expect(error.protocolError.minimumClientVersion).toBe(9);
    expect(error.message).toMatch(/pair again/i);
  });
});
