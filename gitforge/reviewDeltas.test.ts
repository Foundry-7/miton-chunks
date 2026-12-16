import { describe, expect, it } from 'vitest';
import {
  addDraftComment,
  buildSuggestionBody,
  emptyDraft,
  removeDraftComment,
  toSubmitInput,
} from './reviewDeltas';

const LINE = { path: 'src/a.ts', side: 'RIGHT' as const, line: 12, body: 'Rename this.' };

describe('buildSuggestionBody', () => {
  it('wraps the replacement in a suggestion fence after the comment text', () => {
    expect(buildSuggestionBody('Clearer name.', 'const total = 1;')).toBe(
      'Clearer name.\n\n```suggestion\nconst total = 1;\n```',
    );
  });

  it('keeps a replacement that is empty (delete the line) as an empty fence', () => {
    expect(buildSuggestionBody('Remove it.', '')).toBe('Remove it.\n\n```suggestion\n\n```');
  });
});

describe('draft review lifecycle', () => {
  it('holds comments in the draft and returns nothing to post until submit', () => {
    const draft = addDraftComment(emptyDraft(), LINE);
    expect(draft.comments).toEqual([LINE]);
    expect(draft.submitted).toBe(false);
  });

  it('adds a multi-line range on one side and submits it as one batch', () => {
    const draft = addDraftComment(emptyDraft(), { ...LINE, startLine: 10, line: 12 });
    const input = toSubmitInput(draft, 'COMMENT', 'Two small things.');
    expect(input).toEqual({
      event: 'COMMENT',
      body: 'Two small things.',
      comments: [{ ...LINE, startLine: 10, line: 12 }],
    });
  });

  it('refuses a range that starts after it ends', () => {
    expect(() => addDraftComment(emptyDraft(), { ...LINE, startLine: 14, line: 12 })).toThrow(
      /start/i,
    );
  });

  it('refuses an empty comment body and a line below 1', () => {
    expect(() => addDraftComment(emptyDraft(), { ...LINE, body: '  ' })).toThrow(/empty/i);
    expect(() => addDraftComment(emptyDraft(), { ...LINE, line: 0 })).toThrow(/line/i);
  });

  it('removes one draft comment by index without touching the rest', () => {
    const first = addDraftComment(emptyDraft(), LINE);
    const both = addDraftComment(first, { ...LINE, line: 20 });
    const after = removeDraftComment(both, 0);
    expect(after.comments.map((c) => c.line)).toEqual([20]);
  });

  it('requires a body for REQUEST_CHANGES, which GitHub also demands', () => {
    const draft = addDraftComment(emptyDraft(), LINE);
    expect(() => toSubmitInput(draft, 'REQUEST_CHANGES', '  ')).toThrow(/body/i);
  });

  it('refuses to submit a draft that has no comments and no verdict body', () => {
    expect(() => toSubmitInput(emptyDraft(), 'COMMENT', '')).toThrow(/nothing/i);
  });
});
