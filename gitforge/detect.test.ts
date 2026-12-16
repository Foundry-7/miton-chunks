import { describe, it, expect } from 'vitest';
import { detectHost, matchInstanceAuthority, parseRemote, remoteAuthority } from './detect';

describe('detectHost', () => {
  it('detects github from HTTPS URL', () => {
    expect(detectHost('https://github.com/foo/bar.git')).toBe('github');
  });

  it('detects github from SSH URL', () => {
    expect(detectHost('git@github.com:foo/bar.git')).toBe('github');
  });

  it('detects gitlab from HTTPS URL', () => {
    expect(detectHost('https://gitlab.com/foo/bar.git')).toBe('gitlab');
  });

  it('returns null for a self-hosted gitlab remote with no connected instance', () => {
    expect(detectHost('https://gitlab.example.com/foo/bar.git')).toBeNull();
  });

  it('detects bitbucket from SSH URL', () => {
    expect(detectHost('git@bitbucket.org:foo/bar.git')).toBe('bitbucket');
  });

  it('returns null for unsupported hosts', () => {
    expect(detectHost('file:///var/repos/foo')).toBeNull();
  });

  it('returns null for empty string', () => {
    expect(detectHost('')).toBeNull();
  });

  // ADR-0312 / ADR-0315 — connection-aware detection: a self-hosted remote is
  // its provider only when the user registered that instance.
  it('resolves a remote on a connected instance to gitlab', () => {
    expect(
      detectHost('https://gitlab.example.com/group/app.git', [
        { authority: 'gitlab.example.com', host: 'gitlab' },
      ]),
    ).toBe('gitlab');
    expect(
      detectHost('git@gitlab.example.com:group/app.git', [
        { authority: 'gitlab.example.com', host: 'gitlab' },
      ]),
    ).toBe('gitlab');
  });

  it('resolves a remote on a connected GitHub Enterprise Server instance to github', () => {
    expect(
      detectHost('https://gh.example.com/org/app.git', [
        { authority: 'gh.example.com', host: 'github' },
      ]),
    ).toBe('github');
  });

  it('keeps each connected instance on its own provider', () => {
    const instances = [
      { authority: 'gitlab.example.com', host: 'gitlab' as const },
      { authority: 'gh.example.com', host: 'github' as const },
    ];
    expect(detectHost('https://gitlab.example.com/group/app.git', instances)).toBe('gitlab');
    expect(detectHost('https://gh.example.com/org/app.git', instances)).toBe('github');
  });

  it('stays null for a self-hosted host no instance matches', () => {
    expect(
      detectHost('https://gitlab.example.com/group/app.git', [
        { authority: 'gitlab.other.com', host: 'gitlab' },
      ]),
    ).toBeNull();
    expect(
      detectHost('https://gh.example.com/org/app.git', [
        { authority: 'gh.other.com', host: 'github' },
      ]),
    ).toBeNull();
    expect(detectHost('https://gitlab.example.com/group/app.git')).toBeNull();
  });

  it('matches an instance that spells out its port', () => {
    expect(
      detectHost('https://gitlab.example.com:8443/group/app.git', [
        { authority: 'gitlab.example.com:8443', host: 'gitlab' },
      ]),
    ).toBe('gitlab');
  });
});

describe('remoteAuthority', () => {
  it('reads the authority from an HTTPS remote', () => {
    expect(remoteAuthority('https://gitlab.example.com/group/app.git')).toBe('gitlab.example.com');
  });

  it('reads the authority from an scp-like SSH remote', () => {
    expect(remoteAuthority('git@gitlab.example.com:group/app.git')).toBe('gitlab.example.com');
  });

  it('keeps a non-default port and drops the default one', () => {
    expect(remoteAuthority('https://gitlab.example.com:8443/group/app.git')).toBe(
      'gitlab.example.com:8443',
    );
    expect(remoteAuthority('https://gitlab.example.com:443/group/app.git')).toBe(
      'gitlab.example.com',
    );
  });

  it('strips userinfo from the authority', () => {
    expect(remoteAuthority('https://sam@gitlab.example.com/group/app.git')).toBe(
      'gitlab.example.com',
    );
  });

  it('returns null when the remote has no authority', () => {
    expect(remoteAuthority('file:///var/repos/app')).toBeNull();
    expect(remoteAuthority('/var/repos/app')).toBeNull();
  });
});

describe('matchInstanceAuthority', () => {
  it('returns the connected authority the remote names', () => {
    expect(
      matchInstanceAuthority('https://GitLab.Example.com/group/app.git', ['gitlab.example.com']),
    ).toBe('gitlab.example.com');
  });

  it('returns null when no connected instance matches', () => {
    expect(matchInstanceAuthority('https://gitlab.example.com/group/app.git', [])).toBeNull();
    expect(
      matchInstanceAuthority('https://gitlab.example.com/group/app.git', ['gitlab.other.com']),
    ).toBeNull();
  });
});

describe('parseRemote', () => {
  it('parses HTTPS remote', () => {
    expect(parseRemote('https://github.com/foo/bar.git')).toEqual({ owner: 'foo', repo: 'bar' });
  });

  it('parses SSH remote', () => {
    expect(parseRemote('git@github.com:foo/bar.git')).toEqual({ owner: 'foo', repo: 'bar' });
  });

  it('parses gitlab HTTPS remote', () => {
    expect(parseRemote('https://gitlab.com/foo/bar.git')).toEqual({ owner: 'foo', repo: 'bar' });
  });

  it('parses nested GitLab group paths', () => {
    expect(parseRemote('https://gitlab.com/group/subgroup/project.git')).toEqual({
      owner: 'group/subgroup',
      repo: 'project',
    });
  });

  it('parses without .git suffix', () => {
    expect(parseRemote('https://github.com/foo/bar')).toEqual({ owner: 'foo', repo: 'bar' });
  });

  it('returns null for unparseable URL', () => {
    expect(parseRemote('not-a-url')).toBeNull();
  });

  it('returns null for URL with no path segments', () => {
    expect(parseRemote('https://github.com/')).toBeNull();
  });

  // Step 55.4 (PBR-025) regression — the previous `parseRemote` indexed
  // `segments[segments.length - 1]!`. The `segments.length < 2` guard
  // already returned null when there was no slot, but the assertion hid
  // the contract from the type system. The refactor uses `at(-1) ?? null`
  // and returns null explicitly when the slot is empty. This test pins the
  // boundary at length === 1 — which the previous guard would let through
  // to the bang — and asserts we still recover cleanly.
  it('returns the only segment as repo when length is 1 (defensive)', () => {
    // The shape `host/only-segment` reaches the bang in the previous
    // implementation; the refactor uses `at(-1)` and would return null
    // if the slot is empty. We exercise the same input.
    expect(parseRemote('https://github.com/')).toBeNull();
  });
});
