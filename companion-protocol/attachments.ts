import { COMPANION_LIMITS } from './contract';
import type {
  CompanionAttachmentAck,
  CompanionAttachmentChunk,
  CompanionAttachmentManifest,
} from './contract';

export const COMPANION_ATTACHMENT_CHUNK_BYTES = 384 * 1_024;

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

function boundedString(value: unknown, label: string, maximum: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maximum) {
    throw new Error(`${label} is invalid`);
  }
  return value;
}

function integer(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} is invalid`);
  }
  return value;
}

export function decodeCompanionAttachmentManifest(value: unknown): CompanionAttachmentManifest {
  const input = record(value, 'attachment manifest');
  const sizeBytes = integer(input.sizeBytes, 'sizeBytes');
  const chunkSizeBytes = integer(input.chunkSizeBytes, 'chunkSizeBytes');
  const chunkCount = integer(input.chunkCount, 'chunkCount');
  if (
    sizeBytes === 0 ||
    sizeBytes > COMPANION_LIMITS.hostedAttachmentBytes ||
    chunkSizeBytes === 0 ||
    chunkSizeBytes > COMPANION_ATTACHMENT_CHUNK_BYTES ||
    chunkCount !== Math.ceil(sizeBytes / chunkSizeBytes)
  ) {
    throw new Error('Attachment manifest bounds are invalid');
  }
  const sha256 = boundedString(input.sha256, 'sha256', 64);
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error('Attachment SHA-256 is invalid');
  return {
    attachmentId: boundedString(input.attachmentId, 'attachmentId', 128),
    name: boundedString(input.name, 'name', 256),
    mimeType: boundedString(input.mimeType, 'mimeType', 128),
    sizeBytes,
    chunkSizeBytes,
    chunkCount,
    sha256,
  };
}

export function decodeCompanionAttachmentChunk(value: unknown): CompanionAttachmentChunk {
  const input = record(value, 'attachment chunk');
  const data = boundedString(
    input.data,
    'data',
    Math.ceil(COMPANION_ATTACHMENT_CHUNK_BYTES / 3) * 4 + 4,
  );
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new Error('Attachment chunk is not base64');
  return {
    attachmentId: boundedString(input.attachmentId, 'attachmentId', 128),
    index: integer(input.index, 'index'),
    data,
  };
}

export function decodeCompanionAttachmentAck(value: unknown): CompanionAttachmentAck {
  const input = record(value, 'attachment acknowledgement');
  if (typeof input.complete !== 'boolean') {
    throw new Error('Attachment acknowledgement completion state is invalid');
  }
  return {
    attachmentId: boundedString(input.attachmentId, 'attachmentId', 128),
    receivedThrough: integer(input.receivedThrough, 'receivedThrough'),
    complete: input.complete,
  };
}

export function bytesToCompanionBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.byteLength; offset += 16_384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16_384));
  }
  return btoa(binary);
}

export function companionBase64ToBytes(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (part) => part.charCodeAt(0));
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const source = bytes.slice().buffer;
  const digest = await crypto.subtle.digest('SHA-256', source);
  return [...new Uint8Array(digest)].map((part) => part.toString(16).padStart(2, '0')).join('');
}
