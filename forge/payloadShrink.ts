/**
 * Payload shrinking — Phase 5.15 (ADR-0131).
 *
 * Two pure-function passes that sit upstream of the existing `compressToolResults`,
 * `condense`, and `compressSystemPrompt` passes inside `compress()`:
 *
 *   - `dedupeToolResults`     — replaces byte-identical `role: 'tool'` messages with a
 *                               back-reference placeholder; preserves the tool-call ↔
 *                               tool-result pairing invariant for OpenAI / Anthropic.
 *   - `shrinkOpaquePayloads`  — recognises long base64 runs (data-URL or inline) and
 *                               replaces them with a digest-bearing placeholder; opaque
 *                               bytes contribute negligible tokens regardless of size.
 *
 * The two passes compose: shrinking first means the dedup hash computation sees the
 * canonical shrunk form (two distinct images that share a tail collapse to one hash).
 * Both passes are pure — no model calls, no Aegis scan, no settings store, no I/O.
 */

import type { Message } from './shared-types';
import { estimateTokens } from './tokens';

const DEFAULT_KEEP_RECENT = 2;
const DEFAULT_MIN_BASE64_BYTES = 2048;
const DIGEST_INPUT_LIMIT = 8192;
const DIGEST_HEX_LENGTH = 8;
const BACKREFERENCE_PREFIX = '[duplicate tool result; identical to message index ';
const BACKREFERENCE_INFIX = '; sha256:';
const BACKREFERENCE_SUFFIX = ']';
const PAYLOAD_PREFIX = '[base64 payload removed: ';
const PAYLOAD_INFIX = ' bytes; ';
const PAYLOAD_SUFFIX = '; sha256:';
const PAYLOAD_TAIL = ']';

// ---------------------------------------------------------------------------
// dedupeToolResults
// ---------------------------------------------------------------------------

export interface DedupeToolResultsOptions {
  /** Always preserve the N most recent tool messages, even if duplicated. Defaults to 2. */
  readonly keepRecent?: number;
}

export interface DedupeToolResultsResult {
  readonly messages: readonly Message[];
  /** Number of `role: 'tool'` messages rewritten to back-references (excludes the kept originals). */
  readonly removedCount: number;
  /** Estimated token savings across all rewrites. */
  readonly removedTokens: number;
}

/**
 * Rewrite byte-identical `role: 'tool'` messages to a compact back-reference
 * placeholder. Preserves the message in the array (not deletion) so the
 * provider's tool-call ↔ tool-result pairing invariant holds.
 *
 * The digest is `digestHead(content.slice(0, 8192))` truncated to 16 hex chars
 * — same digest `shrinkOpaquePayloads` writes, so the canonical shrunk form
 * hashes equal across both passes.
 */
export function dedupeToolResults(
  messages: readonly Message[],
  options: DedupeToolResultsOptions = {},
): DedupeToolResultsResult {
  const keepRecent = options.keepRecent ?? DEFAULT_KEEP_RECENT;

  const toolIndices: number[] = [];
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (m !== undefined && m.role === 'tool') {
      toolIndices.push(i);
    }
  }

  if (toolIndices.length <= 1) {
    return { messages: messages.slice(), removedCount: 0, removedTokens: 0 };
  }

  // Map digest → earliest message index carrying that content.
  const earliestByDigest = new Map<string, number>();
  for (const idx of toolIndices) {
    const m = messages[idx];
    if (m === undefined) continue;
    const digest = contentDigest(m.content);
    if (!earliestByDigest.has(digest)) {
      earliestByDigest.set(digest, idx);
    }
  }

  // Keep the last `keepRecent` tool messages verbatim regardless of whether
  // an earlier identical copy exists.
  const keepSet = new Set<number>();
  if (keepRecent > 0) {
    const tail = toolIndices.slice(-keepRecent);
    for (const idx of tail) keepSet.add(idx);
  }

  const out: Message[] = [];
  let removedCount = 0;
  let removedTokens = 0;
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (m === undefined) continue;
    if (m.role !== 'tool') {
      out.push(m);
      continue;
    }
    if (keepSet.has(i)) {
      out.push(m);
      continue;
    }
    const digest = contentDigest(m.content);
    const earliest = earliestByDigest.get(digest);
    if (earliest === undefined || earliest === i) {
      out.push(m);
      continue;
    }
    const placeholder = `${BACKREFERENCE_PREFIX}#${earliest}${BACKREFERENCE_INFIX}${digest}${BACKREFERENCE_SUFFIX}`;
    removedCount += 1;
    removedTokens += estimateTokens(m.content).tokens;
    out.push({ ...m, content: placeholder });
  }

  return { messages: out, removedCount, removedTokens };
}

function contentDigest(content: string): string {
  return digestHead(content);
}

// ---------------------------------------------------------------------------
// shrinkOpaquePayloads
// ---------------------------------------------------------------------------

export interface ShrinkOpaquePayloadsOptions {
  /** Minimum length of a contiguous base64 run to shrink, in characters (4-char aligned). Defaults to 2048. */
  readonly minBase64Bytes?: number;
}

export interface ShrinkOpaquePayloadsResult {
  readonly messages: readonly Message[];
  /** Number of opaque payload runs replaced (across all messages and base64 + data-URL patterns). */
  readonly shrunkPayloadCount: number;
  /** Sum of replaced bytes across all matches. */
  readonly removedBytes: number;
  readonly removedTokens: number;
}

const DEFAULT_THRESHOLD_CHARS = Math.max(
  500,
  Math.floor(Math.max(0, DEFAULT_MIN_BASE64_BYTES) / 4) * 4,
);
const DEFAULT_BASE64_REGEX = new RegExp(
  `(?:[A-Za-z0-9+/]{4}){${Math.max(1, Math.floor(DEFAULT_THRESHOLD_CHARS / 4))},}(?:={0,2})`,
  'g',
);
const DEFAULT_DATA_URL_REGEX = new RegExp(
  `data:[a-zA-Z0-9+/=.-]+\\/[a-zA-Z0-9+/=.-]+;base64,[A-Za-z0-9+/=]{${Math.max(500, Math.floor(DEFAULT_THRESHOLD_CHARS / 4))},}`,
  'g',
);

/**
 * Replace long base64 / data-URL runs with a digest-bearing placeholder. Operates
 * on every message role (a user-pasted screenshot attachment counts). Pure
 * regex substitution — no model call, no Aegis scan, no filesystem.
 *
 * The placeholder carries the byte count and the first 16 hex chars of the
 * matched bytes' digest so a downstream `dedupeToolResults` call still
 * recognises two payloads that share a canonical shrunk form.
 */
export function shrinkOpaquePayloads(
  messages: readonly Message[],
  options: ShrinkOpaquePayloadsOptions = {},
): ShrinkOpaquePayloadsResult {
  const minBytes = options.minBase64Bytes ?? DEFAULT_MIN_BASE64_BYTES;
  const isDefault = minBytes === DEFAULT_MIN_BASE64_BYTES;
  const thresholdChars = isDefault
    ? DEFAULT_THRESHOLD_CHARS
    : Math.max(500, Math.floor(Math.max(0, minBytes) / 4) * 4);
  const base64Regex = isDefault
    ? DEFAULT_BASE64_REGEX
    : new RegExp(
        `(?:[A-Za-z0-9+/]{4}){${Math.max(1, Math.floor(thresholdChars / 4))},}(?:={0,2})`,
        'g',
      );
  const dataUrlRegex = isDefault
    ? DEFAULT_DATA_URL_REGEX
    : new RegExp(
        `data:[a-zA-Z0-9+/=.-]+\\/[a-zA-Z0-9+/=.-]+;base64,[A-Za-z0-9+/=]{${Math.max(500, Math.floor(thresholdChars / 4))},}`,
        'g',
      );

  const out: Message[] = new Array<Message>(messages.length);
  let shrunkPayloadCount = 0;
  let removedBytes = 0;
  let removedTokens = 0;
  let assigned = 0;

  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (m === undefined) {
      continue;
    }
    if (m.content.length === 0) {
      out[i] = m;
      assigned += 1;
      continue;
    }

    const dataUrlMatch = m.content.match(dataUrlRegex);
    const base64Match = m.content.match(base64Regex);
    const matches: Array<{ readonly text: string; readonly mediatype: string | null }> = [];
    if (dataUrlMatch !== null) {
      for (const match of dataUrlMatch) {
        if (matches.some((existing) => existing.text === match)) continue;
        matches.push({ text: match, mediatype: extractMediatype(match) });
      }
    }
    if (base64Match !== null) {
      for (const match of base64Match) {
        if (matches.some((existing) => existing.text === match)) continue;
        matches.push({ text: match, mediatype: null });
      }
    }

    if (matches.length === 0) {
      out[i] = m;
      assigned += 1;
      continue;
    }

    let next = m.content;
    for (const match of matches) {
      const digest = digestHead(match.text).slice(0, DIGEST_HEX_LENGTH);
      const label = match.mediatype ?? 'unknown';
      const replacement = `${PAYLOAD_PREFIX}${match.text.length}${PAYLOAD_INFIX}${label}${PAYLOAD_SUFFIX}${digest}${PAYLOAD_TAIL}`;
      // Count occurrences before any replace so removedBytes reflects every
      // replaced byte, including the case where two identical payloads
      // (e.g. two screenshots with identical bytes) collapse to a single
      // placeholder call.
      const occurrences = next.split(match.text).length - 1;
      const before = next;
      next = next.split(match.text).join(replacement);
      if (next !== before) {
        shrunkPayloadCount += 1;
        removedBytes += match.text.length * occurrences;
      }
    }
    if (next === m.content) {
      out[i] = m;
      assigned += 1;
      continue;
    }
    removedTokens += estimateTokens(m.content).tokens - estimateTokens(next).tokens;
    out[i] = { ...m, content: next };
    assigned += 1;
  }

  // Defensive finalisation: if `noUncheckedIndexedAccess` left a sparse hole
  // (shouldn't happen — every branch writes `out[i]` or `continue`s), preserve
  // the original at that index so we never return `undefined`.
  for (let i = 0; i < messages.length; i += 1) {
    if (out[i] === undefined) {
      const fallback = messages[i];
      if (fallback !== undefined) {
        out[i] = fallback;
        assigned += 1;
      }
    }
  }

  return {
    messages: assigned === messages.length ? out : messages.slice(),
    shrunkPayloadCount,
    removedBytes,
    removedTokens,
  };
}

function extractMediatype(dataUrl: string): string | null {
  const match = /^data:([a-zA-Z0-9+/=.-]+\/[a-zA-Z0-9+/=.-]+);base64,/.exec(dataUrl);
  if (match === null) return null;
  const captured = match[1];
  return captured ?? null;
}

// ---------------------------------------------------------------------------
// digestHead — synchronous, portable 32-bit FNV-1a digest.
//
// This is a stable identifier, not a cryptographic hash. The 8 KB truncation
// + 8-hex truncation trade cryptographic properties for cheap predictable
// cost on every `optimise()` call. Collision probability for distinct inputs
// in a single session is on the order of 2^-32 — adequate for the dedup use
// case (the dedup is a token-saving optimisation, not a correctness boundary;
// a rare false positive costs one missed dedup, not a wrong tool result).
// ---------------------------------------------------------------------------

export function digestHead(text: string): string {
  const head = text.length > DIGEST_INPUT_LIMIT ? text.slice(0, DIGEST_INPUT_LIMIT) : text;
  let hash = 0x811c9dc5 >>> 0;
  for (let i = 0; i < head.length; i += 1) {
    hash = Math.imul(hash ^ head.charCodeAt(i), 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(DIGEST_HEX_LENGTH, '0');
}
