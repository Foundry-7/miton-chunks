import { describe, expect, it } from 'vitest';

import { createCompanionNoisePeer, type CompanionNoisePeer } from '../index';

describe('CompanionNoisePeer', () => {
  it('carries decrypted application frames across an opaque transport', async () => {
    const captured: Uint8Array[] = [];
    const hostInbound: Uint8Array[] = [];
    const deviceInbound: Uint8Array[] = [];
    let host: CompanionNoisePeer | null = null;
    let device: CompanionNoisePeer | null = null;
    const sharedSecret = new Uint8Array(32).fill(91);

    host = await createCompanionNoisePeer({
      role: 'responder',
      identitySeed: new Uint8Array(32).fill(1),
      staticNoiseKey: new Uint8Array(32).fill(2),
      pairingSecret: sharedSecret,
      sendCiphertext: (packet) => {
        captured.push(packet.slice());
        if (device) device.receiveCiphertext(packet);
        else deviceInbound.push(packet.slice());
      },
    });
    device = await createCompanionNoisePeer({
      role: 'initiator',
      identitySeed: new Uint8Array(32).fill(3),
      staticNoiseKey: new Uint8Array(32).fill(4),
      pairingSecret: sharedSecret,
      sendCiphertext: (packet) => {
        captured.push(packet.slice());
        if (host) host.receiveCiphertext(packet);
        else hostInbound.push(packet.slice());
      },
    });
    for (const packet of hostInbound) host.receiveCiphertext(packet);
    for (const packet of deviceInbound) device.receiveCiphertext(packet);
    await Promise.all([host.ready, device.ready]);

    const plaintext = new TextEncoder().encode('project snapshot sentinel');
    const received = new Promise<Uint8Array>((resolve) => host?.onPlaintext(resolve));
    device.sendPlaintext(plaintext);

    expect(await received).toEqual(plaintext);
    const secondPlaintext = new TextEncoder().encode('second companion frame sentinel');
    const secondReceived = new Promise<Uint8Array>((resolve) => host?.onPlaintext(resolve));
    device.sendPlaintext(secondPlaintext);
    expect(await secondReceived).toEqual(secondPlaintext);
    expect(
      new TextDecoder().decode(
        captured.reduce((all, packet) => {
          const joined = new Uint8Array(all.byteLength + packet.byteLength);
          joined.set(all);
          joined.set(packet, all.byteLength);
          return joined;
        }, new Uint8Array()),
      ),
    ).not.toContain('project snapshot sentinel');
    host.close();
    device.close();
  });

  it('fails the handshake when the pairing secrets differ', async () => {
    let host: CompanionNoisePeer | null = null;
    let device: CompanionNoisePeer | null = null;
    host = await createCompanionNoisePeer({
      role: 'responder',
      identitySeed: new Uint8Array(32).fill(1),
      staticNoiseKey: new Uint8Array(32).fill(2),
      pairingSecret: new Uint8Array(32).fill(5),
      sendCiphertext: (packet) => device?.receiveCiphertext(packet),
    });
    device = await createCompanionNoisePeer({
      role: 'initiator',
      identitySeed: new Uint8Array(32).fill(3),
      staticNoiseKey: new Uint8Array(32).fill(4),
      pairingSecret: new Uint8Array(32).fill(6),
      sendCiphertext: (packet) => host?.receiveCiphertext(packet),
    });

    await expect(Promise.all([host.ready, device.ready])).rejects.toThrow();
    host.close();
    device.close();
  });

  it('surfaces encrypted transport failures and closes its plaintext queue', async () => {
    let host: CompanionNoisePeer | null = null;
    let device: CompanionNoisePeer | null = null;
    let failDeviceSend = false;
    let rejectFailure: ((error: Error) => void) | null = null;
    const failure = new Promise<Error>((resolve) => {
      rejectFailure = resolve;
    });
    const sharedSecret = new Uint8Array(32).fill(91);
    host = await createCompanionNoisePeer({
      role: 'responder',
      identitySeed: new Uint8Array(32).fill(1),
      staticNoiseKey: new Uint8Array(32).fill(2),
      pairingSecret: sharedSecret,
      sendCiphertext: (packet) => device?.receiveCiphertext(packet),
    });
    device = await createCompanionNoisePeer({
      role: 'initiator',
      identitySeed: new Uint8Array(32).fill(3),
      staticNoiseKey: new Uint8Array(32).fill(4),
      pairingSecret: sharedSecret,
      sendCiphertext: (packet) => {
        if (failDeviceSend) throw new Error('simulated socket send failure');
        host?.receiveCiphertext(packet);
      },
      onError: (error) => rejectFailure?.(error),
    });
    await Promise.all([host.ready, device.ready]);

    failDeviceSend = true;
    device.sendPlaintext(new TextEncoder().encode('outbound command'));
    await expect(failure).resolves.toEqual(new Error('simulated socket send failure'));
    expect(() => device?.sendPlaintext(new Uint8Array([1]))).toThrow('Noise peer is closed');
    host.close();
    device.close();
  });
});
