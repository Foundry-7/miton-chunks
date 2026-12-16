/**
 * Per-project credentials tests — covers the six scenarios required by
 * `docs/implementation_tracker.md` §14.1.3: Vault-only, CWD-only, walk-up,
 * mixed precedence, malformed YAML graceful skip, account switching when
 * multiple `github:` blocks exist.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  parseCredentialsYaml,
  readCredentialsFile,
  resolveProjectCredential,
  resolveAllProjectCredentials,
  pickAccountForProvider,
  PROJECT_CREDENTIAL_PROVIDERS,
  type ProjectCredentialProvider,
} from './credentials';
import type { EnvFileReader } from './env';

/**
 * Step 56.3: the resolver's last precedence step is a `<PROVIDER>_TOKEN`
 * process-environment fallback, and the cases below that assert "no source
 * provides a value" never cleared it. On any host that exports one — CI, a
 * credentialed container, a developer with `GITHUB_TOKEN` in their shell —
 * three of these tests failed while passing everywhere else. The suite now
 * owns its environment instead of inheriting the host's.
 */
const savedTokens = new Map<string, string | undefined>();

beforeEach(() => {
  savedTokens.clear();
  for (const provider of PROJECT_CREDENTIAL_PROVIDERS) {
    const name = `${provider.toUpperCase()}_TOKEN`;
    savedTokens.set(name, process.env[name]);
    delete process.env[name];
  }
});

afterEach(() => {
  for (const [name, value] of savedTokens) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function fakeReader(files: Record<string, string>, gitRoot?: string | null): EnvFileReader {
  return {
    async readFile(filePath) {
      if (filePath in files) return files[filePath];
      throw new Error(`Not found: ${filePath}`);
    },
    async findGitRoot() {
      return gitRoot ?? null;
    },
  };
}

describe('parseCredentialsYaml', () => {
  it('parses a single provider block', () => {
    const yaml = ['github:', '  token: ghp_work', '  account: james-work'].join('\n');
    const out = parseCredentialsYaml(yaml);
    expect(out).toEqual({
      github: { token: 'ghp_work', account: 'james-work' },
    });
  });

  it('parses multiple provider blocks', () => {
    const yaml = [
      'github:',
      '  token: ghp_a',
      '  account: a',
      'gitlab:',
      '  token: glpat-b',
      '  account: b',
    ].join('\n');
    const out = parseCredentialsYaml(yaml);
    expect(out).toEqual({
      github: { token: 'ghp_a', account: 'a' },
      gitlab: { token: 'glpat-b', account: 'b' },
    });
  });

  it('strips surrounding quotes on values', () => {
    const yaml = ['github:', '  token: "quoted-value"', "  account: 'single'"].join('\n');
    const out = parseCredentialsYaml(yaml);
    expect(out.github?.token).toBe('quoted-value');
    expect(out.github?.account).toBe('single');
  });

  it('skips blank lines and # comments', () => {
    const yaml = ['# header', '', 'github:', '  # inline comment', '  token: ghp', ''].join('\n');
    const out = parseCredentialsYaml(yaml);
    expect(out).toEqual({ github: { token: 'ghp' } });
  });

  it('skips malformed lines silently', () => {
    const yaml = ['garbage line', 'github:', 'no-colon-line', '  token: ok'].join('\n');
    const out = parseCredentialsYaml(yaml);
    expect(out).toEqual({ github: { token: 'ok' } });
  });

  it('skips lines with tabs', () => {
    const yaml = ['github:', '\ttoken: ghp_tab', '  account: a'].join('\n');
    const out = parseCredentialsYaml(yaml);
    // tab-indented line is skipped; account parses normally
    expect(out.github?.token).toBeUndefined();
    expect(out.github?.account).toBe('a');
  });

  it('handles CRLF line endings', () => {
    const yaml = 'github:\r\n  token: ghp\r\n  account: a\r\n';
    const out = parseCredentialsYaml(yaml);
    expect(out).toEqual({ github: { token: 'ghp', account: 'a' } });
  });
});

describe('readCredentialsFile', () => {
  it('returns empty map on missing file', async () => {
    const reader = fakeReader({});
    const out = await readCredentialsFile('/nope/.zeus/.credentials.yaml', reader);
    expect(out).toEqual({});
  });

  it('returns parsed map on present file', async () => {
    const reader = fakeReader({
      '/proj/.zeus/.credentials.yaml': 'github:\n  token: ghp\n',
    });
    const out = await readCredentialsFile('/proj/.zeus/.credentials.yaml', reader);
    expect(out).toEqual({ github: { token: 'ghp' } });
  });

  it('returns empty map on malformed contents rather than throwing', async () => {
    const reader = fakeReader({ '/proj/.zeus/.credentials.yaml': '::garbage::' });
    const out = await readCredentialsFile('/proj/.zeus/.credentials.yaml', reader);
    expect(out).toEqual({});
  });
});

describe('resolveProjectCredential — precedence chain', () => {
  it('Vault-only path: returns Vault value', async () => {
    const reader = fakeReader({}, null);
    const out = await resolveProjectCredential('github', '/proj', null, reader, async (n) =>
      n === 'github' ? 'vault-token' : null,
    );
    expect(out?.token).toBe('vault-token');
    expect(out?.sourcePath).toBeNull();
  });

  it('CWD-only path: reads .zeus/.credentials.yaml from CWD', async () => {
    const reader = fakeReader(
      { '/proj/.zeus/.credentials.yaml': 'github:\n  token: cwd-token\n  account: work\n' },
      null,
    );
    const out = await resolveProjectCredential('github', '/proj', null, reader, async () => null);
    expect(out?.token).toBe('cwd-token');
    expect(out?.account).toBe('work');
    expect(out?.sourcePath).toBe('/proj/.zeus/.credentials.yaml');
  });

  it('walk-up path: reads .zeus/.credentials.yaml from project root', async () => {
    const reader = fakeReader(
      { '/repo/.zeus/.credentials.yaml': 'github:\n  token: root-token\n' },
      null,
    );
    const out = await resolveProjectCredential(
      'github',
      '/repo/sub/pkg',
      '/repo',
      reader,
      async () => null,
    );
    expect(out?.token).toBe('root-token');
    expect(out?.sourcePath).toBe('/repo/.zeus/.credentials.yaml');
  });

  it('mixed precedence: Vault wins over CWD wins over walk-root wins over process.env', async () => {
    const reader = fakeReader(
      {
        '/repo/proj/.zeus/.credentials.yaml': 'github:\n  token: cwd-tok\n',
        '/repo/.zeus/.credentials.yaml': 'github:\n  token: root-tok\n',
      },
      null,
    );

    // Vault wins
    const vaulted = await resolveProjectCredential(
      'github',
      '/repo/proj',
      '/repo',
      reader,
      async () => 'vault-tok',
    );
    expect(vaulted?.token).toBe('vault-tok');

    // CWD wins over root when Vault is empty
    const cwdWon = await resolveProjectCredential(
      'github',
      '/repo/proj',
      '/repo',
      reader,
      async () => null,
    );
    expect(cwdWon?.token).toBe('cwd-tok');
    expect(cwdWon?.sourcePath).toBe('/repo/proj/.zeus/.credentials.yaml');
  });

  it('process.env is the final fallback after CWD and walk-root', async () => {
    const reader = fakeReader({}, null);
    const original = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = 'env-tok';
    try {
      const out = await resolveProjectCredential('github', '/proj', null, reader, async () => null);
      expect(out?.token).toBe('env-tok');
      expect(out?.sourcePath).toBeNull();
    } finally {
      if (original === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = original;
    }
  });

  it('returns null when no source provides a value', async () => {
    const reader = fakeReader({}, null);
    const out = await resolveProjectCredential('github', '/proj', null, reader, async () => null);
    expect(out).toBeNull();
  });

  it('malformed YAML is skipped silently', async () => {
    const reader = fakeReader({
      '/proj/.zeus/.credentials.yaml': ':::\nmalformed::\n  ::\n',
    });
    const out = await resolveProjectCredential('github', '/proj', null, reader, async () => null);
    expect(out).toBeNull();
  });
});

describe('resolveAllProjectCredentials', () => {
  it('returns one entry per provider that has a credential', async () => {
    const reader = fakeReader(
      {
        '/proj/.zeus/.credentials.yaml': [
          'github:',
          '  token: ghp',
          'gitlab:',
          '  token: glpat',
        ].join('\n'),
      },
      null,
    );
    const out = await resolveAllProjectCredentials('/proj', null, reader, async () => null);
    expect(out).toHaveLength(2);
    const providers = out.map((e) => e.provider).sort();
    expect(providers).toEqual(['github', 'gitlab']);
  });

  it('empty when no credentials configured anywhere', async () => {
    const reader = fakeReader({}, null);
    const out = await resolveAllProjectCredentials('/proj', null, reader, async () => null);
    expect(out).toEqual([]);
  });
});

describe('pickAccountForProvider', () => {
  it('picks the preferred account when present', () => {
    const entries = {
      github: { token: 'ghp-work', account: 'work' },
      'github.personal': { token: 'ghp-personal', account: 'personal' },
    };
    const picked = pickAccountForProvider(
      entries as Record<string, Partial<{ token: string; account: string }>>,
      'github' as ProjectCredentialProvider,
      'personal',
    );
    expect(picked).toEqual({ token: 'ghp-personal', account: 'personal' });
  });

  it('falls back to the first matching provider block', () => {
    const entries = {
      github: { token: 'ghp-a', account: 'a' },
    };
    const picked = pickAccountForProvider(
      entries as Record<string, Partial<{ token: string; account: string }>>,
      'github' as ProjectCredentialProvider,
    );
    expect(picked).toEqual({ token: 'ghp-a', account: 'a' });
  });

  it('returns null when no matching provider', () => {
    const picked = pickAccountForProvider({}, 'github' as ProjectCredentialProvider);
    expect(picked).toBeNull();
  });
});

describe('Aegis redaction invariant', () => {
  it('resolver never logs token values', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const reader = fakeReader(
        { '/proj/.zeus/.credentials.yaml': 'github:\n  token: supersecret-tok\n' },
        null,
      );
      const out = await resolveProjectCredential('github', '/proj', null, reader, async () => null);
      expect(out?.token).toBe('supersecret-tok');
      const combined = [...logSpy.mock.calls, ...errorSpy.mock.calls]
        .map((c) => c.map(String).join(' '))
        .join('\n');
      expect(combined).not.toContain('supersecret-tok');
    } finally {
      logSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});
