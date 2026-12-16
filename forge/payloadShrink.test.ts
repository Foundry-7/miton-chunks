/**
 * Colocated tests for Phase 5.15 payload shrinking (ADR-0131).
 *
 * Pure-function coverage for the two upstream-of-compress() passes:
 *
 *   - dedupeToolResults   (5.15.1)
 *   - shrinkOpaquePayloads (5.15.2)
 */

import { describe, it, expect } from 'vitest';
import type { Message } from './shared-types';
import { dedupeToolResults, shrinkOpaquePayloads, digestHead } from './payloadShrink';

function toolMessage(content: string, toolCallId = 'tc1'): Message {
  return { role: 'tool', toolCallId, content };
}

function textMessage(content: string, role: 'user' | 'assistant' | 'system' = 'user'): Message {
  return { role, content };
}

describe('digestHead', () => {
  it('is deterministic across calls on the same input', () => {
    expect(digestHead('hello world')).toBe(digestHead('hello world'));
  });

  it('changes when the input changes', () => {
    expect(digestHead('alpha')).not.toBe(digestHead('omega'));
  });

  it('truncates the input to the first 8 KB — a 5 MB blob and its head should still match an equivalent head', () => {
    const head = 'x'.repeat(8192);
    const giant = `${head}${'y'.repeat(5_000_000)}`;
    expect(digestHead(head)).toBe(digestHead(giant));
  });

  it('returns 8 hex characters', () => {
    expect(digestHead('anything')).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe('dedupeToolResults()', () => {
  it('passes through an empty list unchanged', () => {
    const result = dedupeToolResults([]);
    expect(result.removedCount).toBe(0);
    expect(result.removedTokens).toBe(0);
    expect(result.messages).toEqual([]);
  });

  it('passes through when there are no duplicates', () => {
    const messages: Message[] = [
      toolMessage('read /etc/hosts', 'tc1'),
      toolMessage('read /etc/passwd', 'tc2'),
      toolMessage('run ls', 'tc3'),
    ];
    const result = dedupeToolResults(messages);
    expect(result.removedCount).toBe(0);
    expect(result.removedTokens).toBe(0);
    expect(result.messages).toEqual(messages);
  });

  it('does not dedupe when there is only a single tool message', () => {
    const messages: Message[] = [toolMessage('only one', 'tc1')];
    const result = dedupeToolResults(messages);
    expect(result.removedCount).toBe(0);
    expect(result.messages).toEqual(messages);
  });

  it('rewrites a single duplicate with a back-reference to the earliest', () => {
    const messages: Message[] = [
      toolMessage('read /etc/hosts', 'tc1'),
      toolMessage('run ls', 'tc2'),
      toolMessage('read /etc/hosts', 'tc3'),
    ];
    // keepRecent: 0 so the dedup actually fires (default keepRecent: 2 would
    // protect both copies verbatim given only two tool messages).
    const result = dedupeToolResults(messages, { keepRecent: 0 });
    expect(result.removedCount).toBe(1);
    expect(result.messages.length).toBe(3);
    const rewritten = result.messages[2];
    expect(rewritten?.role).toBe('tool');
    expect(rewritten?.content).toMatch(
      /^\[duplicate tool result; identical to message index #0; sha256:[0-9a-f]{8}\]$/,
    );
    expect(result.removedTokens).toBeGreaterThan(0);
  });

  it('collapses N duplicates to one back-reference + N placeholders (keepRecent:0)', () => {
    const messages: Message[] = Array.from({ length: 5 }, (_, i) =>
      toolMessage('read /etc/hosts', `tc${i}`),
    );
    const result = dedupeToolResults(messages, { keepRecent: 0 });
    expect(result.removedCount).toBe(4);
    const first = result.messages[0];
    expect(first?.content).toBe('read /etc/hosts');
    for (let i = 1; i < 5; i += 1) {
      const m = result.messages[i];
      expect(m?.content).toMatch(/^\[duplicate tool result/);
    }
  });

  it('preserves the keepRecent tail verbatim, rewriting only older duplicates', () => {
    const messages: Message[] = [
      toolMessage('read /etc/hosts', 'tc0'),
      toolMessage('run ls', 'tc1'),
      toolMessage('read /etc/hosts', 'tc2'),
      toolMessage('read /etc/hosts', 'tc3'),
      toolMessage('read /etc/hosts', 'tc4'),
    ];
    const result = dedupeToolResults(messages, { keepRecent: 2 });
    // The last two tool messages (indices 3 + 4) stay verbatim regardless.
    // Index 0 is the origin so it stays. Index 2 (older than keep window)
    // is rewritten to a back-reference.
    expect(result.removedCount).toBe(1);
    expect(result.messages[0]?.content).toBe('read /etc/hosts');
    expect(result.messages[2]?.content).toMatch(
      /^\[duplicate tool result; identical to message index #0/,
    );
    expect(result.messages[3]?.content).toBe('read /etc/hosts');
    expect(result.messages[4]?.content).toBe('read /etc/hosts');
  });

  it('is idempotent — re-running on already-deduped content with distinct final digests is a no-op', () => {
    const messages: Message[] = [
      toolMessage('payload-A', 'tc1'),
      toolMessage('payload-A', 'tc2'),
      toolMessage('payload-B', 'tc3'),
    ];
    const first = dedupeToolResults(messages, { keepRecent: 0 });
    // tc1 carries payload-A; tc2 is rewritten to a back-reference to tc1; tc3 is unique.
    expect(first.removedCount).toBe(1);
    const second = dedupeToolResults(first.messages, { keepRecent: 0 });
    expect(second.removedCount).toBe(0);
    expect(second.messages.map((m) => m.content)).toEqual(first.messages.map((m) => m.content));
  });

  it('uses the same digest as shrinkOpaquePayloads when applied first', () => {
    const messages: Message[] = [
      toolMessage('screenshot', 'tc1'),
      toolMessage(`data:image/png;base64,${'A'.repeat(3000)}xyz`, 'tc2'),
      toolMessage(`data:image/png;base64,${'A'.repeat(3000)}xyz`, 'tc3'),
      toolMessage(`data:image/png;base64,${'A'.repeat(3000)}xyz`, 'tc4'),
    ];
    const shrunk = shrinkOpaquePayloads(messages, { minBase64Bytes: 2048 });
    // All three data-URL messages have identical placeholder content after shrink.
    // keepRecent: 0 so we can demonstrate the cross-pass dedup without the
    // protective tail window masking the rewrite.
    const deduped = dedupeToolResults(shrunk.messages, { keepRecent: 0 });
    expect(deduped.removedCount).toBeGreaterThanOrEqual(1);
  });

  it('never touches non-tool messages', () => {
    const messages: Message[] = [
      textMessage('hello', 'user'),
      textMessage('hi', 'assistant'),
      toolMessage('same', 'tc1'),
      toolMessage('same', 'tc2'),
      textMessage('follow up', 'user'),
    ];
    const result = dedupeToolResults(messages, { keepRecent: 0 });
    expect(result.messages[0]?.role).toBe('user');
    expect(result.messages[0]?.content).toBe('hello');
    expect(result.messages[1]?.role).toBe('assistant');
    expect(result.messages[1]?.content).toBe('hi');
    expect(result.messages[4]?.role).toBe('user');
    expect(result.messages[4]?.content).toBe('follow up');
    expect(result.removedCount).toBe(1);
  });
});

describe('shrinkOpaquePayloads()', () => {
  it('passes through messages without long base64 unchanged', () => {
    const messages: Message[] = [textMessage('just plain text, no payloads')];
    const result = shrinkOpaquePayloads(messages);
    expect(result.shrunkPayloadCount).toBe(0);
    expect(result.removedBytes).toBe(0);
    expect(result.removedTokens).toBe(0);
    expect(result.messages[0]?.content).toBe('just plain text, no payloads');
  });

  it('does not shrink short base64 runs', () => {
    const short = 'A'.repeat(100);
    const messages: Message[] = [textMessage(`prefix ${short} suffix`)];
    const result = shrinkOpaquePayloads(messages);
    expect(result.shrunkPayloadCount).toBe(0);
    expect(result.messages[0]?.content).toBe(messages[0]?.content);
  });

  it('does not shrink a benign 40-char hash (well under the 2048-char threshold)', () => {
    const benignHash = 'A'.repeat(40);
    const messages: Message[] = [textMessage(`sha256=${benignHash} rest of the line`)];
    const result = shrinkOpaquePayloads(messages, { minBase64Bytes: 2048 });
    expect(result.shrunkPayloadCount).toBe(0);
  });

  it('shrinks a long inline base64 run with the placeholder format', () => {
    const long = 'B'.repeat(2500);
    const messages: Message[] = [textMessage(`prefix ${long} suffix`)];
    const result = shrinkOpaquePayloads(messages, { minBase64Bytes: 2048 });
    expect(result.shrunkPayloadCount).toBe(1);
    expect(result.removedBytes).toBe(2500);
    const content = result.messages[0]?.content ?? '';
    expect(content).toMatch(/\[base64 payload removed: 2500 bytes; unknown; sha256:[0-9a-f]{8}\]/);
    expect(content).toContain('prefix');
    expect(content).toContain('suffix');
  });

  it('preserves the mediatype on data-URL matches', () => {
    const long = 'C'.repeat(2500);
    const dataUrl = `data:image/png;base64,${long}`;
    const messages: Message[] = [textMessage(`img=${dataUrl} after`)];
    const result = shrinkOpaquePayloads(messages, { minBase64Bytes: 2048 });
    expect(result.shrunkPayloadCount).toBe(1);
    expect(result.messages[0]?.content).toMatch(/image\/png/);
    expect(result.messages[0]?.content).toMatch(/bytes;/);
  });

  it('shrinks all distinct base64 runs in a single message', () => {
    const a = 'D'.repeat(2500);
    const b = 'E'.repeat(2500);
    const messages: Message[] = [textMessage(`${a} middle ${b} end`)];
    const result = shrinkOpaquePayloads(messages, { minBase64Bytes: 2048 });
    expect(result.shrunkPayloadCount).toBe(2);
    expect(result.removedBytes).toBe(5000);
  });

  it('collapses identical repeats within a single message to one back-reference', () => {
    const long = 'L'.repeat(2500);
    const messages: Message[] = [textMessage(`${long} middle ${long} end`)];
    const result = shrinkOpaquePayloads(messages, { minBase64Bytes: 2048 });
    // Identical byte strings hash equal, so both occurrences collapse to a single
    // placeholder call (the global replace covers both occurrences at once).
    expect(result.shrunkPayloadCount).toBe(1);
    expect(result.removedBytes).toBe(5000);
  });

  it('operates on every message role, not only role: tool', () => {
    const long = 'E'.repeat(2500);
    const messages: Message[] = [
      { role: 'user', content: long },
      { role: 'assistant', content: long },
      { role: 'system', content: long },
    ];
    const result = shrinkOpaquePayloads(messages, { minBase64Bytes: 2048 });
    expect(result.shrunkPayloadCount).toBe(3);
  });

  it('honours the aggressive-mode threshold by shrinking a 600-char payload when minBase64Bytes is 512', () => {
    const long = 'F'.repeat(600);
    const messages: Message[] = [textMessage(`p ${long} s`)];
    const result = shrinkOpaquePayloads(messages, { minBase64Bytes: 512 });
    expect(result.shrunkPayloadCount).toBe(1);
  });

  it('still passes through a 600-char payload when the default 2048-char threshold is in force', () => {
    const long = 'G'.repeat(600);
    const messages: Message[] = [textMessage(`p ${long} s`)];
    const result = shrinkOpaquePayloads(messages, { minBase64Bytes: 2048 });
    expect(result.shrunkPayloadCount).toBe(0);
  });

  it('is idempotent — re-running on the already-shrunk output is a no-op', () => {
    const long = 'H'.repeat(2500);
    const messages: Message[] = [textMessage(`p ${long} s`)];
    const once = shrinkOpaquePayloads(messages, { minBase64Bytes: 2048 });
    const twice = shrinkOpaquePayloads(once.messages, { minBase64Bytes: 2048 });
    expect(twice.shrunkPayloadCount).toBe(0);
    expect(twice.messages[0]?.content).toBe(once.messages[0]?.content);
  });

  it('produces identical digests for identical payloads (so dedupe can recognise them)', () => {
    const long1 = 'I'.repeat(2500);
    const long2 = 'I'.repeat(2500);
    const a = shrinkOpaquePayloads([textMessage(`p ${long1} s`)], { minBase64Bytes: 2048 });
    const b = shrinkOpaquePayloads([textMessage(`p ${long2} s`)], { minBase64Bytes: 2048 });
    expect(a.messages[0]?.content).toBe(b.messages[0]?.content);
  });

  it('produces different digests for different payloads', () => {
    const a = shrinkOpaquePayloads([textMessage(`p ${'J'.repeat(2500)} s`)], {
      minBase64Bytes: 2048,
    });
    const b = shrinkOpaquePayloads([textMessage(`p ${'K'.repeat(2500)} s`)], {
      minBase64Bytes: 2048,
    });
    expect(a.messages[0]?.content).not.toBe(b.messages[0]?.content);
  });

  it('does not shrink empty messages', () => {
    const messages: Message[] = [textMessage(''), toolMessage('', 'tc1')];
    const result = shrinkOpaquePayloads(messages, { minBase64Bytes: 2048 });
    expect(result.shrunkPayloadCount).toBe(0);
    expect(result.messages[0]?.content).toBe('');
    expect(result.messages[1]?.content).toBe('');
  });
});
