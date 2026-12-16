import { describe, it, expect, vi } from 'vitest';
import { parseFrontmatter } from './frontmatter';

describe('parseFrontmatter', () => {
  it('reads a known execution_mode and ignores an unknown one', () => {
    const known = parseFrontmatter('---\nname: x\ndescription: y\nexecution_mode: chat\n---\nbody');
    expect(known.meta.executionMode).toBe('chat');
    const unknown = parseFrontmatter(
      '---\nname: x\ndescription: y\nexecution_mode: root\n---\nbody',
    );
    expect(unknown.meta.executionMode).toBeUndefined();
  });

  it('extracts scalar fields from YAML frontmatter', () => {
    const raw = `---
name: code-review
description: Perform a code review
model_preference: reasoning
preferred_model: example/model-9
category: code_review
max_turns: 15
tags: [code, quality]
---

Body text here.`;

    const { meta, body, legacyFields } = parseFrontmatter(raw);
    expect(meta.name).toBe('code-review');
    expect(meta.description).toBe('Perform a code review');
    expect(meta.slashCommand).toBeUndefined();
    expect(meta.modelPreference).toBe('reasoning');
    expect(meta.preferredModel).toBe('example/model-9');
    expect(meta.category).toBe('code_review');
    expect(meta.maxTurns).toBe(15);
    expect(meta.tags).toEqual(['code', 'quality']);
    expect(body).toBe('Body text here.');
    expect(legacyFields).toEqual([]);
  });

  it('parses tools_required as an inline array', () => {
    const raw = `---
name: test
description: Test art
tools_required: [read, glob, grep]
---

Body.`;

    const { meta } = parseFrontmatter(raw);
    expect(meta.toolsRequired).toEqual(['read', 'glob', 'grep']);
  });

  it('strips quoted values', () => {
    const raw = `---
name: "quoted-name"
description: 'quoted desc'
---

Body.`;

    const { meta } = parseFrontmatter(raw);
    expect(meta.name).toBe('quoted-name');
    expect(meta.description).toBe('quoted desc');
  });

  it('returns full content as body when no frontmatter fence', () => {
    const raw = 'Just plain markdown with no frontmatter.';
    const { meta, body } = parseFrontmatter(raw);
    expect(meta).toEqual({});
    expect(body).toBe(raw);
  });

  it('returns full content as body when fence is unclosed', () => {
    const raw = '---\nname: broken\nBody without closing fence.';
    const { meta, body } = parseFrontmatter(raw);
    expect(meta).toEqual({});
    expect(body).toBe(raw);
  });

  it('handles empty frontmatter', () => {
    const raw = '---\n---\nBody.';
    const { meta, body } = parseFrontmatter(raw);
    expect(meta).toEqual({});
    expect(body).toBe('Body.');
  });

  it('handles single-element tools_required without brackets', () => {
    const raw = `---
name: test
description: Test
tools_required: read
---

Body.`;

    const { meta } = parseFrontmatter(raw);
    expect(meta.toolsRequired).toEqual(['read']);
  });

  it('skips unknown keys without error', () => {
    const raw = `---
name: test
description: Test
custom_key: ignored
---

Body.`;

    const { meta } = parseFrontmatter(raw);
    expect(meta.name).toBe('test');
    expect((meta as Record<string, unknown>).custom_key).toBeUndefined();
  });

  it('ignores invalid max_turns values', () => {
    const raw = `---
name: test
description: Test
max_turns: not-a-number
---

Body.`;

    const { meta } = parseFrontmatter(raw);
    expect(meta.maxTurns).toBeUndefined();
  });

  it('ignores invalid routing categories', () => {
    const raw = `---
name: test
description: Test
category: unsupported
---

Body.`;

    const { meta } = parseFrontmatter(raw);
    expect(meta.category).toBeUndefined();
  });

  it('parses version, author, and mode', () => {
    const raw = `---
name: test
description: Test
version: 1.0.0
author: Jane Doe
mode: replace
---

Body.`;

    const { meta } = parseFrontmatter(raw);
    expect(meta.version).toBe('1.0.0');
    expect(meta.author).toBe('Jane Doe');
    expect(meta.mode).toBe('replace');
  });

  it('parses requires and files as arrays', () => {
    const raw = `---
name: test
description: Test
requires: [node, git]
files: [README.md, CHANGELOG.md]
---

Body.`;

    const { meta } = parseFrontmatter(raw);
    expect(meta.requires).toEqual(['node', 'git']);
    expect(meta.files).toEqual(['README.md', 'CHANGELOG.md']);
  });

  it('parses disable_model_invocation as boolean', () => {
    const raw = `---
name: test
description: Test
disable_model_invocation: true
---

Body.`;

    const { meta } = parseFrontmatter(raw);
    expect(meta.disableModelInvocation).toBe(true);
  });

  it('ignore invalid mode values', () => {
    const raw = `---
name: test
description: Test
mode: invalid_mode
---

Body.`;

    const { meta } = parseFrontmatter(raw);
    expect(meta.mode).toBeUndefined();
  });

  // ── Phase 14.1.1 / ADR-0082 §1: legacy slash_command field ──────────

  it('captures slash_command as a legacy field and excludes it from meta', () => {
    const raw = `---
name: code-review
description: Code review
slash_command: review
---

Body.`;

    const { meta, legacyFields, extras } = parseFrontmatter(raw);
    expect(meta.slashCommand).toBeUndefined();
    expect(legacyFields).toEqual(['slash_command']);
    expect(extras).not.toHaveProperty('slash_command');
  });

  it('does not emit a migration log from the parser (registry owns that)', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      parseFrontmatter('---\nname: x\ndescription: y\nslash_command: z\n---\nBody.');
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});
