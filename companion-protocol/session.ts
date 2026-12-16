import { keys } from '@libp2p/crypto';
import type { NoiseComponents } from '@chainsafe/libp2p-noise';
import { peerIdFromPrivateKey } from '@libp2p/peer-id';

import { createCompanionNoise } from './noise';

interface NoiseDuplex {
  source: AsyncIterable<Uint8Array>;
  sink(source: AsyncIterable<Uint8Array>): Promise<void>;
}

interface NoiseSecuredConnection {
  conn: NoiseDuplex;
  remotePeer: { toString(): string };
}

interface NoiseEncrypter {
  secureInbound(connection: NoiseDuplex): Promise<NoiseSecuredConnection>;
  secureOutbound(connection: NoiseDuplex): Promise<NoiseSecuredConnection>;
}

const MAX_QUEUED_CHUNKS = 512;

class AsyncByteQueue implements AsyncIterable<Uint8Array> {
  private readonly queued: Uint8Array[] = [];
  private readonly waiting: Array<(result: IteratorResult<Uint8Array>) => void> = [];
  private ended = false;

  push(value: Uint8Array): void {
    if (this.ended) return;
    const waiter = this.waiting.shift();
    if (waiter) {
      waiter({ done: false, value });
    } else {
      if (this.queued.length >= MAX_QUEUED_CHUNKS) {
        this.queued.shift();
      }
      this.queued.push(value);
    }
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    for (const waiter of this.waiting.splice(0)) waiter({ done: true, value: undefined });
  }

  [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
    return {
      next: async () => {
        const value = this.queued.shift();
        if (value) return { done: false, value };
        if (this.ended) return { done: true, value: undefined };
        return await new Promise<IteratorResult<Uint8Array>>((resolve) => {
          this.waiting.push(resolve);
        });
      },
    };
  }
}

function noiseComponents(privateKey: unknown): NoiseComponents {
  const compatibleKey = privateKey as unknown as NoiseComponents['privateKey'];
  const quietLogger = Object.assign((..._values: unknown[]) => undefined, {
    error: (..._values: unknown[]) => undefined,
    trace: (..._values: unknown[]) => undefined,
    enabled: false,
    newScope: () => quietLogger,
  });
  return {
    privateKey: compatibleKey,
    peerId: peerIdFromPrivateKey(compatibleKey),
    logger: { forComponent: () => quietLogger },
    upgrader: {
      getStreamMuxers: () => new Map(),
    } as unknown as NoiseComponents['upgrader'],
  };
}

function bytesOf(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (
    typeof value === 'object' &&
    value !== null &&
    'subarray' in value &&
    typeof value.subarray === 'function'
  ) {
    const bytes: unknown = value.subarray();
    if (bytes instanceof Uint8Array) return bytes;
  }
  throw new Error('Noise stream produced an invalid byte chunk');
}

export interface CompanionNoisePeerOptions {
  readonly role: 'initiator' | 'responder';
  readonly identitySeed: Uint8Array;
  readonly staticNoiseKey: Uint8Array;
  readonly pairingSecret: Uint8Array;
  readonly sendCiphertext: (packet: Uint8Array) => void;
  readonly onError?: (error: Error) => void;
}

export interface CompanionNoisePeer {
  readonly ready: Promise<{ remotePeerId: string }>;
  receiveCiphertext(packet: Uint8Array): void;
  sendPlaintext(packet: Uint8Array): void;
  onPlaintext(listener: (packet: Uint8Array) => void): () => void;
  close(): void;
}

export async function companionPeerIdFromIdentitySeed(identitySeed: Uint8Array): Promise<string> {
  if (identitySeed.byteLength !== 32) {
    throw new Error('Noise identity seed must contain exactly 32 bytes');
  }
  const privateKey = await keys.generateKeyPairFromSeed('Ed25519', identitySeed);
  const components = noiseComponents(privateKey);
  return components.peerId.toString();
}

export async function createCompanionNoisePeer(
  options: CompanionNoisePeerOptions,
): Promise<CompanionNoisePeer> {
  if (options.identitySeed.byteLength !== 32) {
    throw new Error('Noise identity seed must contain exactly 32 bytes');
  }
  const privateKey = await keys.generateKeyPairFromSeed('Ed25519', options.identitySeed);
  const incomingCiphertext = new AsyncByteQueue();
  const outgoingPlaintext = new AsyncByteQueue();
  const plaintextListeners = new Set<(packet: Uint8Array) => void>();
  let closed = false;
  const fail = (reason: unknown): void => {
    if (closed) return;
    closed = true;
    incomingCiphertext.end();
    outgoingPlaintext.end();
    options.onError?.(
      reason instanceof Error ? reason : new Error('The encrypted companion transport failed.'),
    );
  };
  const raw: NoiseDuplex = {
    source: incomingCiphertext,
    sink: async (source) => {
      for await (const packet of source) {
        if (closed) continue;
        try {
          options.sendCiphertext(bytesOf(packet).slice());
        } catch (error) {
          fail(error);
          throw error;
        }
      }
    },
  };
  const encrypter = createCompanionNoise(
    options.staticNoiseKey,
    options.pairingSecret,
  )(noiseComponents(privateKey)) as unknown as NoiseEncrypter;
  const ready = (async () => {
    const secured =
      options.role === 'initiator'
        ? await encrypter.secureOutbound(raw)
        : await encrypter.secureInbound(raw);
    void secured.conn.sink(outgoingPlaintext).catch(fail);
    void (async () => {
      try {
        for await (const packet of secured.conn.source) {
          const bytes = bytesOf(packet).slice();
          for (const listener of plaintextListeners) listener(bytes);
        }
      } catch (error) {
        fail(error);
      } finally {
        incomingCiphertext.end();
        outgoingPlaintext.end();
        if (!closed) fail(new Error('The encrypted companion transport closed.'));
      }
    })();
    return { remotePeerId: secured.remotePeer.toString() };
  })();

  return {
    ready,
    receiveCiphertext(packet): void {
      if (!closed) incomingCiphertext.push(packet.slice());
    },
    sendPlaintext(packet): void {
      if (closed) throw new Error('Noise peer is closed');
      outgoingPlaintext.push(packet.slice());
    },
    onPlaintext(listener): () => void {
      plaintextListeners.add(listener);
      return () => plaintextListeners.delete(listener);
    },
    close(): void {
      if (closed) return;
      closed = true;
      incomingCiphertext.end();
      outgoingPlaintext.end();
      plaintextListeners.clear();
    },
  };
}
