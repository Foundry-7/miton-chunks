import { describe, expect, it } from 'vitest';

import {
  bytesToCompanionBase64,
  companionBase64ToBytes,
  decodeCompanionAttachmentChunk,
  decodeCompanionAttachmentManifest,
  sha256Hex,
} from './attachments';

describe('companion attachments', () => {
  it('validates bounded manifests and round-trips chunk bytes', async () => {
    const bytes = new TextEncoder().encode('Miton attachment');
    const sha256 = await sha256Hex(bytes);
    expect(
      decodeCompanionAttachmentManifest({
        attachmentId: 'attachment-1',
        name: 'notes.txt',
        mimeType: 'text/plain',
        sizeBytes: bytes.byteLength,
        chunkSizeBytes: bytes.byteLength,
        chunkCount: 1,
        sha256,
      }).sha256,
    ).toBe(sha256);
    const data = bytesToCompanionBase64(bytes);
    expect(
      companionBase64ToBytes(
        decodeCompanionAttachmentChunk({
          attachmentId: 'attachment-1',
          index: 0,
          data,
        }).data,
      ),
    ).toEqual(bytes);
  });

  it('rejects hosted attachments above the 25 MiB bound', () => {
    expect(() =>
      decodeCompanionAttachmentManifest({
        attachmentId: 'attachment-1',
        name: 'too-large.bin',
        mimeType: 'application/octet-stream',
        sizeBytes: 26_214_401,
        chunkSizeBytes: 393_216,
        chunkCount: 67,
        sha256: 'a'.repeat(64),
      }),
    ).toThrow('bounds');
  });
});
