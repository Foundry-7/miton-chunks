import type { ForgeHost } from './types';

/**
 * The authority a remote names — `host`, or `host:port` when a non-default
 * port is spelled out. `null` when the remote has no authority (a local path).
 * Default ports (`:443`, `:80`) are dropped so `gitlab.example.com:443` and
 * `gitlab.example.com` name the same instance (mirrors the Rust
 * `gitlab_instance::authority_of`).
 */
export function remoteAuthority(remoteUrl: string): string | null {
  const url = remoteUrl.trim();
  if (url.length === 0) return null;
  let authority: string;
  const schemeIdx = url.indexOf('://');
  if (schemeIdx !== -1) {
    const rest = url.slice(schemeIdx + 3);
    const end = rest.search(/[/]/);
    authority = end === -1 ? rest : rest.slice(0, end);
  } else if (url.includes('@') && url.includes(':')) {
    const at = url.lastIndexOf('@');
    const colon = url.indexOf(':', at);
    authority = colon === -1 ? url.slice(at + 1) : url.slice(at + 1, colon);
  } else {
    return null;
  }
  const userinfo = authority.lastIndexOf('@');
  if (userinfo !== -1) authority = authority.slice(userinfo + 1);
  let normalised = authority.toLowerCase();
  if (normalised.endsWith(':443') || normalised.endsWith(':80')) {
    normalised = normalised.slice(0, normalised.lastIndexOf(':'));
  }
  return normalised.length > 0 ? normalised : null;
}

/**
 * The connected self-hosted instance a remote belongs to, by authority
 * (ADR-0312, ADR-0315). `null` when no connected instance matches — a
 * `gitlab.` or `github.` host is never assumed to be one the user registered.
 */
export function matchInstanceAuthority(
  remoteUrl: string,
  instanceAuthorities: readonly string[],
): string | null {
  const authority = remoteAuthority(remoteUrl);
  if (authority === null) return null;
  return (
    instanceAuthorities.find((candidate) => candidate.trim().toLowerCase() === authority) ?? null
  );
}

/** A connected self-hosted instance and the provider it was connected as. */
export interface ConnectedInstance {
  /** The instance's authority (`host`, or `host:port`), lower-cased. */
  readonly authority: string;
  /** Only self-hosted providers have instances: GitHub Enterprise Server, GitLab, Bitbucket Server / Data Center (ADR-0317). */
  readonly host: Extract<
    ForgeHost,
    'github' | 'gitlab' | 'bitbucket' | 'gitea' | 'forgejo' | 'gerrit'
  >;
}

/**
 * Detect a supported forge host from a git remote URL.
 *
 * ADR-0312 / ADR-0315 — a remote on a *connected* self-hosted instance is
 * that instance's provider, matched by authority. Anything else self-hosted
 * still returns null so the UI shows an honest disconnected state: this rule
 * is connection-aware on purpose, and the wider host-shape rule stays
 * `prHostFromRemote`'s (the CLI creation flow has no connections to match).
 */
export function detectHost(
  remoteUrl: string,
  instances: readonly ConnectedInstance[] = [],
): ForgeHost | null {
  const authorities = instances.map((entry) => entry.authority);
  const matched = matchInstanceAuthority(remoteUrl, authorities);
  if (matched !== null) {
    return instances.find((entry) => entry.authority === matched)?.host ?? null;
  }
  const url = remoteUrl.trim().toLowerCase();
  if (url.includes('github.com')) return 'github';
  if (url.includes('gitlab.com')) return 'gitlab';
  if (url.includes('bitbucket.org')) return 'bitbucket';
  if (url.includes('codeberg.org') || url.includes('forgejo.')) return 'forgejo';
  if (url.includes('gitea.')) return 'gitea';
  if (url.includes('gerrit.') || url.includes('googlesource.com')) return 'gerrit';
  return null;
}

/**
 * Parse owner/repo from a remote URL.
 *
 * Nested GitLab group paths keep all but the last segment as `owner`
 * (e.g. `group/subgroup/project` → owner=`group/subgroup`, repo=`project`).
 */
export function parseRemote(remoteUrl: string): { owner: string; repo: string } | null {
  const url = remoteUrl.trim();
  let path: string;

  const schemeIdx = url.indexOf('://');
  if (schemeIdx !== -1) {
    const rest = url.slice(schemeIdx + 3);
    const slash = rest.indexOf('/');
    if (slash === -1) return null;
    path = rest.slice(slash + 1);
  } else if (url.includes('@') && url.includes(':')) {
    const colon = url.indexOf(':');
    path = url.slice(colon + 1);
  } else {
    return null;
  }

  const cleaned = path.replace(/\.git$/, '');
  const segments = cleaned.split('/').filter((s) => s.length > 0);
  if (segments.length < 2) return null;
  const repo = segments.at(-1);
  if (!repo) return null;
  const owner = segments.slice(0, -1).join('/');
  return { owner, repo };
}
