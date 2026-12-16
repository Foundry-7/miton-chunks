/**
 * Review deltas (Step 63.1, absorb C11): multi-line range comments, suggested
 * changes, and a draft review that holds comments locally until one batched
 * submit. Pure; the forge adapter sends the result.
 */
import type { ForgeReviewEvent, ForgeReviewSubmitInput, ForgeReviewThreadInput } from './types';

export interface DraftReview {
  readonly comments: readonly ForgeReviewThreadInput[];
  /** True once the draft has been turned into a submit payload. */
  readonly submitted: boolean;
}

export function emptyDraft(): DraftReview {
  return { comments: [], submitted: false };
}

/**
 * A GitHub-style suggestion: the comment text, then a fenced block whose body
 * replaces the anchored line(s) when the author applies it.
 */
export function buildSuggestionBody(comment: string, replacement: string): string {
  return `${comment.trim()}\n\n\`\`\`suggestion\n${replacement}\n\`\`\``;
}

export function addDraftComment(draft: DraftReview, input: ForgeReviewThreadInput): DraftReview {
  if (input.body.trim().length === 0) throw new Error('A draft comment cannot be empty.');
  if (!Number.isInteger(input.line) || input.line < 1) {
    throw new Error('A draft comment needs a line of 1 or more.');
  }
  if (input.startLine !== undefined) {
    if (!Number.isInteger(input.startLine) || input.startLine < 1 || input.startLine > input.line) {
      throw new Error('A range must start on a line at or above its end line.');
    }
  }
  return { ...draft, comments: [...draft.comments, input] };
}

export function removeDraftComment(draft: DraftReview, index: number): DraftReview {
  if (index < 0 || index >= draft.comments.length) return draft;
  return { ...draft, comments: draft.comments.filter((_, i) => i !== index) };
}

/**
 * The single batched submit. Refuses an empty review (nothing to say) and a
 * change request without a body, matching what the forges enforce.
 */
export function toSubmitInput(
  draft: DraftReview,
  event: ForgeReviewEvent,
  body: string,
): ForgeReviewSubmitInput {
  const text = body.trim();
  if (event === 'REQUEST_CHANGES' && text.length === 0) {
    throw new Error('Requesting changes needs a review body explaining them.');
  }
  if (event === 'COMMENT' && draft.comments.length === 0 && text.length === 0) {
    throw new Error('Nothing to submit: add a comment or a review body.');
  }
  return {
    event,
    body: text,
    ...(draft.comments.length > 0 ? { comments: draft.comments } : {}),
  };
}
