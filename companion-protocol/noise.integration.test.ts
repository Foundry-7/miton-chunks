import { keys } from '@libp2p/crypto';
import type { NoiseComponents } from '@chainsafe/libp2p-noise';
import { peerIdFromPrivateKey } from '@libp2p/peer-id';
import { duplexPair } from 'it-pair/duplex';
import { describe, expect, it } from 'vitest';

import { createCompanionNoise } from '../index';

type PairStream = ReturnType<typeof duplexPair<Uint8Array>>[number];

interface TestSecuredConnection {
  conn: PairStream;
  remotePeer: { toString(): string };
}

interface TestNoiseEncrypter {
  secureOutbound(connection: PairStream): Promise<TestSecuredConnection>;
  secureInbound(connection: PairStream): Promise<TestSecuredConnection>;
}

function components(privateKey: Awaited<ReturnType<typeof keys.generateKeyPair>>): NoiseComponents {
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
    logger: {
      forComponent: () => quietLogger,
    },
    upgrader: {
      getStreamMuxers: () => new Map(),
    } as unknown as NoiseComponents['upgrader'],
  };
}

function peerIdOf(privateKey: Awaited<ReturnType<typeof keys.generateKeyPair>>): string {
  return peerIdFromPrivateKey(privateKey as unknown as NoiseComponents['privateKey']).toString();
}

async function first(stream: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  for await (const chunk of stream) return chunk;
  throw new Error('Encrypted stream closed before a message arrived');
}

describe('companion Noise integration', () => {
  it('performs an authenticated XX handshake and keeps plaintext off the transport', async () => {
    const initiatorKey = await keys.generateKeyPair('Ed25519');
    const responderKey = await keys.generateKeyPair('Ed25519');
    const [initiatorRaw, responderRaw] = duplexPair<Uint8Array>();
    const captured: Uint8Array[] = [];
    const tappedInitiator: PairStream = {
      source: initiatorRaw.source,
      sink: async (source) =>
        await initiatorRaw.sink(
          (async function* () {
            for await (const chunk of source) {
              captured.push(chunk.slice());
              yield chunk;
            }
          })(),
        ),
    };
    const initiator = createCompanionNoise(new Uint8Array(32).fill(11))(
      components(initiatorKey),
    ) as unknown as TestNoiseEncrypter;
    const responder = createCompanionNoise(new Uint8Array(32).fill(12))(
      components(responderKey),
    ) as unknown as TestNoiseEncrypter;

    const [outbound, inbound] = await Promise.all([
      initiator.secureOutbound(tappedInitiator),
      responder.secureInbound(responderRaw),
    ]);
    expect(outbound.remotePeer.toString()).toBe(peerIdOf(responderKey));
    expect(inbound.remotePeer.toString()).toBe(peerIdOf(initiatorKey));

    const plaintext = new TextEncoder().encode('companion packet capture sentinel');
    const received = first(inbound.conn.source);
    await outbound.conn.sink(
      (async function* () {
        yield plaintext;
      })(),
    );
    expect(await received).toEqual(plaintext);

    const captureText = new TextDecoder().decode(
      captured.reduce((all, packet) => {
        const joined = new Uint8Array(all.byteLength + packet.byteLength);
        joined.set(all);
        joined.set(packet, all.byteLength);
        return joined;
      }, new Uint8Array()),
    );
    expect(captureText).not.toContain('companion packet capture sentinel');
  });
});
