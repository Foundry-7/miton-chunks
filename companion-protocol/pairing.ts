import { COMPANION_LIMITS } from './contract';

export type PairingVerification = 'verified' | 'rejected' | 'expired' | 'locked';

export interface CompanionPairingChallengeOptions {
  secret: Uint8Array;
  createdAt: number;
}

function codeFromSecret(secret: Uint8Array): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let state = 0x811c9dc5;
  let code = '';
  for (const byte of secret) {
    state = Math.imul(state ^ byte, 0x01000193) >>> 0;
  }
  for (let index = 0; index < 12; index += 1) {
    state = Math.imul(state ^ (secret[index % secret.length] ?? 0), 0x01000193) >>> 0;
    code += alphabet[state & 31];
  }
  return code;
}

function equalCode(left: string, right: string): boolean {
  const width = Math.max(left.length, right.length);
  let difference = left.length ^ right.length;
  for (let index = 0; index < width; index += 1) {
    difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return difference === 0;
}

export class CompanionPairingChallenge {
  readonly code: string;
  private failedAttempts = 0;
  private locked = false;
  private used = false;

  constructor(private readonly options: CompanionPairingChallengeOptions) {
    if (options.secret.byteLength !== 32) {
      throw new Error('Pairing secret must contain exactly 32 bytes');
    }
    this.code = codeFromSecret(options.secret);
  }

  verify(code: string, now: number): PairingVerification {
    if (this.locked || this.used) return 'locked';
    if (now - this.options.createdAt >= COMPANION_LIMITS.pairingLifetimeMs) return 'expired';
    if (equalCode(code, this.code)) {
      this.used = true;
      return 'verified';
    }
    this.failedAttempts += 1;
    if (this.failedAttempts >= COMPANION_LIMITS.manualPairingAttempts) {
      this.locked = true;
      return 'locked';
    }
    return 'rejected';
  }
}
