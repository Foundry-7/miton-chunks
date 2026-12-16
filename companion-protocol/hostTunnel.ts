import { COMPANION_LIMITS } from './contract';

const HOST_FRAME = 1;

export interface CompanionHostTunnelFrame {
  readonly connectionId: string;
  readonly ciphertext: Uint8Array;
}

export function encodeCompanionHostTunnelFrame(
  connectionId: string,
  ciphertext: Uint8Array,
): Uint8Array {
  const encodedId = new TextEncoder().encode(connectionId);
  if (encodedId.byteLength === 0 || encodedId.byteLength > 255) {
    throw new Error('Companion connection id is invalid');
  }
  if (ciphertext.byteLength > COMPANION_LIMITS.encryptedFrameBytes) {
    throw new Error('Companion ciphertext exceeds 1 MiB');
  }
  const packet = new Uint8Array(2 + encodedId.byteLength + ciphertext.byteLength);
  packet[0] = HOST_FRAME;
  packet[1] = encodedId.byteLength;
  packet.set(encodedId, 2);
  packet.set(ciphertext, 2 + encodedId.byteLength);
  return packet;
}

export function decodeCompanionHostTunnelFrame(packet: Uint8Array): CompanionHostTunnelFrame {
  const idLength = packet[1] ?? 0;
  if (packet[0] !== HOST_FRAME || idLength === 0 || packet.byteLength < 2 + idLength) {
    throw new Error('Companion host tunnel frame is invalid');
  }
  const ciphertext = packet.slice(2 + idLength);
  if (ciphertext.byteLength > COMPANION_LIMITS.encryptedFrameBytes) {
    throw new Error('Companion ciphertext exceeds 1 MiB');
  }
  return {
    connectionId: new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(
      packet.slice(2, 2 + idLength),
    ),
    ciphertext,
  };
}
