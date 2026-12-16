import { describe, it, expect } from 'vitest';
import {
  mergeRequestNoun,
  mergeRequestNounPlural,
  mergeRequestShort,
  mergeRequestShortPlural,
} from './hosts';

describe('host-aware merge request vocabulary (ADR-0311)', () => {
  it('names the review unit the way each host does', () => {
    expect(mergeRequestNoun('gitlab')).toBe('merge request');
    expect(mergeRequestNoun('github')).toBe('pull request');
    expect(mergeRequestNoun('bitbucket')).toBe('pull request');
    expect(mergeRequestShort('gitlab')).toBe('MR');
    expect(mergeRequestShort('github')).toBe('PR');
  });

  it('plurals stay regular', () => {
    expect(mergeRequestNounPlural('gitlab')).toBe('merge requests');
    expect(mergeRequestNounPlural('bitbucket')).toBe('pull requests');
    expect(mergeRequestShortPlural('gitlab')).toBe('MRs');
    expect(mergeRequestShortPlural('github')).toBe('PRs');
  });
});
