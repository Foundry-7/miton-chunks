import { COMPANION_LIMITS } from './contract';
import { CompanionProtocolError } from './validation';

const HEADER_BYTES = 4;

function concatenate(left: Uint8Array, right: Uint8Array): Uint8Array {
  if (left.byteLength === 0) return right.slice();
  const joined = new Uint8Array(left.byteLength + right.byteLength);
  joined.set(left);
  joined.set(right, left.byteLength);
  return joined;
}

export function encodeCompanionFrame(payload: Uint8Array): Uint8Array {
  if (payload.byteLength > COMPANION_LIMITS.encryptedFrameBytes) {
    throw new CompanionProtocolError('payload_too_large', 'encrypted frame exceeds 1 MiB');
  }
  const frame = new Uint8Array(HEADER_BYTES + payload.byteLength);
  new DataView(frame.buffer).setUint32(0, payload.byteLength);
  frame.set(payload, HEADER_BYTES);
  return frame;
}

export class CompanionFrameDecoder {
  private pending: Uint8Array<ArrayBufferLike> = new Uint8Array();

  push(chunk: Uint8Array): Uint8Array[] {
    this.pending = concatenate(this.pending, chunk);
    const frames: Uint8Array[] = [];
    let offset = 0;
    while (this.pending.byteLength - offset >= HEADER_BYTES) {
      const length = new DataView(
        this.pending.buffer,
        this.pending.byteOffset + offset,
        HEADER_BYTES,
      ).getUint32(0);
      if (length > COMPANION_LIMITS.encryptedFrameBytes) {
        this.pending = new Uint8Array();
        throw new CompanionProtocolError('payload_too_large', 'encrypted frame exceeds 1 MiB');
      }
      const frameEnd = offset + HEADER_BYTES + length;
      if (frameEnd > this.pending.byteLength) break;
      frames.push(this.pending.slice(offset + HEADER_BYTES, frameEnd));
      offset = frameEnd;
    }
    if (offset > 0) this.pending = this.pending.slice(offset);
    return frames;
  }

  reset(): void {
    this.pending = new Uint8Array();
  }
}
