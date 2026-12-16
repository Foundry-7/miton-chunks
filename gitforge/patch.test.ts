import { describe, expect, it } from 'vitest';
import { capPatch, PR_PATCH_MAX_CHARS, splitMultiFilePatch } from './patch';

describe('capPatch', () => {
  it('passes through short patches', () => {
    expect(capPatch('@@ -1 +1 @@\n+ok\n')).toEqual({
      patch: '@@ -1 +1 @@\n+ok\n',
      truncated: false,
    });
  });

  it('truncates oversized patches', () => {
    const huge = 'a'.repeat(PR_PATCH_MAX_CHARS + 10);
    const result = capPatch(huge);
    expect(result.truncated).toBe(true);
    expect(result.patch).toHaveLength(PR_PATCH_MAX_CHARS);
  });

  it('treats empty as null', () => {
    expect(capPatch('')).toEqual({ patch: null, truncated: false });
    expect(capPatch(null)).toEqual({ patch: null, truncated: false });
  });
});

describe('splitMultiFilePatch', () => {
  it('keys patches by the new-side path', () => {
    const diff = [
      'diff --git a/old.ts b/new.ts',
      '--- a/old.ts',
      '+++ b/new.ts',
      '@@ -1 +1 @@',
      '-a',
      '+b',
      'diff --git a/keep.ts b/keep.ts',
      '@@ -1 +1 @@',
      '+c',
    ].join('\n');
    const map = splitMultiFilePatch(diff);
    expect([...map.keys()]).toEqual(['new.ts', 'keep.ts']);
    expect(map.get('new.ts')).toContain('+b');
  });
});
