/**
 * Host-aware vocabulary for the Git surface (ADR-0311). GitLab calls the
 * review unit a merge request; GitHub and Bitbucket call it a pull request.
 * Presentation only — the normalised model says `ForgePR` everywhere.
 */
import type { ForgeHost } from './types';

/** The host's own noun for the review unit, lower case. */
export function mergeRequestNoun(host: ForgeHost): 'merge request' | 'pull request' {
  return host === 'gitlab' ? 'merge request' : 'pull request';
}

/** The host's own short noun for the review unit. */
export function mergeRequestShort(host: ForgeHost): 'MR' | 'PR' {
  return host === 'gitlab' ? 'MR' : 'PR';
}

/** Plural of {@link mergeRequestNoun}. */
export function mergeRequestNounPlural(host: ForgeHost): 'merge requests' | 'pull requests' {
  return host === 'gitlab' ? 'merge requests' : 'pull requests';
}

/** Plural of {@link mergeRequestShort}. */
export function mergeRequestShortPlural(host: ForgeHost): 'MRs' | 'PRs' {
  return host === 'gitlab' ? 'MRs' : 'PRs';
}

/** Title-case plural, for panel headers. */
export function mergeRequestTitlePlural(host: ForgeHost): 'Merge requests' | 'Pull requests' {
  return host === 'gitlab' ? 'Merge requests' : 'Pull requests';
}

/** Title-case singular, for sentence starts and headings. */
export function mergeRequestTitle(host: ForgeHost): 'Merge request' | 'Pull request' {
  return host === 'gitlab' ? 'Merge request' : 'Pull request';
}

/**
 * The PR-creation host rule — the Rust `detect_pr_host` match in
 * `commands/pr.rs` (wider than `detectHost`: self-hosted `gitlab.` / `bitbucket.`
 * remotes count here because the creation flow shells out to CLIs rather than
 * the OAuth proxies). Keep in sync with that function; the noun seam rides it.
 */
export function prHostFromRemote(remoteUrl: string): ForgeHost | null {
  const url = remoteUrl.trim().toLowerCase();
  if (url.includes('github.com')) return 'github';
  if (url.includes('gitlab.com') || url.includes('gitlab.')) return 'gitlab';
  if (url.includes('bitbucket.org') || url.includes('bitbucket.')) return 'bitbucket';
  if (url.includes('codeberg.org') || url.includes('forgejo.')) return 'forgejo';
  if (url.includes('gitea.')) return 'gitea';
  if (url.includes('gerrit.') || url.includes('googlesource.com')) return 'gerrit';
  return null;
}
