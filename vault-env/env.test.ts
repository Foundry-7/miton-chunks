/**
 * Read-only `.env` resolver tests — covers the six scenarios required by
 * `docs/implementation_tracker.md` §14.1.3: Vault-only, CWD-only, walk-up,
 * mixed precedence, malformed `.env` graceful skip, Aegis redaction invariant
 * (the loader never logs the resolved value).
 */

import { describe, it, expect, vi } from 'vitest';
import { parseEnvFile, readEnvFile, resolveProviderKey, type EnvFileReader } from './env';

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

describe('parseEnvFile', () => {
  it('parses simple key=value pairs', () => {
    const out = parseEnvFile('FOO=bar\nBAZ=qux');
    expect(out).toEqual({ FOO: 'bar', BAZ: 'qux' });
  });

  it('strips double and single quotes', () => {
    const out = parseEnvFile('A="hello world"\nB=\'single quoted\'');
    expect(out).toEqual({ A: 'hello world', B: 'single quoted' });
  });

  it('skips blank lines and # comments', () => {
    const out = parseEnvFile('\n# leading comment\nKEY=value\n# trailing\n');
    expect(out).toEqual({ KEY: 'value' });
  });

  it('strips inline # comments on unquoted values', () => {
    const out = parseEnvFile('KEY=value # comment');
    expect(out).toEqual({ KEY: 'value' });
  });

  it('preserves # inside quoted values', () => {
    const out = parseEnvFile('KEY="value # with hash"');
    expect(out).toEqual({ KEY: 'value # with hash' });
  });

  it('skips malformed lines without throwing', () => {
    const out = parseEnvFile('=novalue\nnoeq\nKEY=ok');
    expect(out).toEqual({ KEY: 'ok' });
  });

  it('handles CRLF line endings', () => {
    const out = parseEnvFile('A=1\r\nB=2\r\n');
    expect(out).toEqual({ A: '1', B: '2' });
  });
});

describe('readEnvFile', () => {
  it('returns empty map on missing file', async () => {
    const reader = fakeReader({});
    const out = await readEnvFile('/nope/.env', reader);
    expect(out).toEqual({});
  });

  it('returns parsed map on present file', async () => {
    const reader = fakeReader({ '/x/.env': 'OPENAI_API_KEY=sk-test' });
    const out = await readEnvFile('/x/.env', reader);
    expect(out).toEqual({ OPENAI_API_KEY: 'sk-test' });
  });

  it('returns empty map on malformed contents rather than throwing', async () => {
    const reader = fakeReader({ '/x/.env': 'garbage no equals\n===\n' });
    const out = await readEnvFile('/x/.env', reader);
    expect(out).toEqual({});
  });
});

describe('resolveProviderKey — precedence chain', () => {
  it('Vault-only path: returns Vault value with no sourcePath', async () => {
    const reader = fakeReader({}, null);
    const out = await resolveProviderKey(
      'OPENAI_API_KEY',
      '/proj',
      reader,
      async () => 'vault-secret',
    );
    expect(out).toEqual({
      name: 'OPENAI_API_KEY',
      value: 'vault-secret',
      source: 'vault',
      sourcePath: null,
    });
  });

  it('falls through Vault null to process.env', async () => {
    const reader = fakeReader({}, null);
    const original = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = 'proc-secret';
    try {
      const out = await resolveProviderKey('OPENAI_API_KEY', '/proj', reader, async () => null);
      expect(out?.source).toBe('process.env');
      expect(out?.value).toBe('proc-secret');
    } finally {
      if (original === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = original;
    }
  });

  it('CWD-only path: reads .env from CWD', async () => {
    const reader = fakeReader({ '/proj/.env': 'OPENAI_API_KEY=sk-cwd' }, null);
    const out = await resolveProviderKey('OPENAI_API_KEY', '/proj', reader, async () => null);
    expect(out?.source).toBe('cwd-dotenv');
    expect(out?.value).toBe('sk-cwd');
    expect(out?.sourcePath).toBe('/proj/.env');
  });

  it('walk-up path: reads .env from git root when CWD has no .env', async () => {
    const reader = fakeReader({ '/repo/.env': 'OPENAI_API_KEY=sk-root' }, '/repo');
    const out = await resolveProviderKey(
      'OPENAI_API_KEY',
      '/repo/sub/pkg',
      reader,
      async () => null,
    );
    expect(out?.source).toBe('walk-root-dotenv');
    expect(out?.value).toBe('sk-root');
    expect(out?.sourcePath).toBe('/repo/.env');
  });

  it('mixed precedence: Vault wins over process.env wins over CWD wins over root', async () => {
    const reader = fakeReader(
      {
        '/repo/proj/.env': 'OPENAI_API_KEY=sk-cwd',
        '/repo/.env': 'OPENAI_API_KEY=sk-root',
      },
      '/repo',
    );
    const original = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = 'sk-proc';
    try {
      // Vault wins
      const vaulted = await resolveProviderKey(
        'OPENAI_API_KEY',
        '/repo/proj',
        reader,
        async () => 'sk-vault',
      );
      expect(vaulted?.value).toBe('sk-vault');

      // process.env wins over files
      const procd = await resolveProviderKey(
        'OPENAI_API_KEY',
        '/repo/proj',
        reader,
        async () => null,
      );
      expect(procd?.source).toBe('process.env');
      expect(procd?.value).toBe('sk-proc');

      // CWD wins over root
      delete process.env.OPENAI_API_KEY;
      const cwdWon = await resolveProviderKey(
        'OPENAI_API_KEY',
        '/repo/proj',
        reader,
        async () => null,
      );
      expect(cwdWon?.source).toBe('cwd-dotenv');
      expect(cwdWon?.value).toBe('sk-cwd');
    } finally {
      if (original === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = original;
    }
  });

  it('malformed .env is skipped silently, falls through to next source', async () => {
    const reader = fakeReader(
      {
        '/proj/.env': 'not a valid line\n===\n',
      },
      null,
    );
    const out = await resolveProviderKey('OPENAI_API_KEY', '/proj', reader, async () => null);
    expect(out).toBeNull();
  });

  it('returns null when no source provides a value', async () => {
    const reader = fakeReader({}, null);
    const out = await resolveProviderKey('OPENAI_API_KEY', '/proj', reader, async () => null);
    expect(out).toBeNull();
  });

  it('skips walk-up when CWD is the git root', async () => {
    const reader = fakeReader({}, '/repo');
    const out = await resolveProviderKey('OPENAI_API_KEY', '/repo', reader, async () => null);
    expect(out).toBeNull();
  });

  it('Aegis redaction invariant: loader never logs the resolved value', async () => {
    // Indirect test: confirm the resolver returns structured data and does
    // not call console.log itself. Any future regression that adds logging
    // of the value will be caught here.
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const reader = fakeReader({ '/proj/.env': 'OPENAI_API_KEY=sk-supersecret' }, null);
      const out = await resolveProviderKey('OPENAI_API_KEY', '/proj', reader, async () => null);
      expect(out?.value).toBe('sk-supersecret');
      const allCalls = [...logSpy.mock.calls, ...errorSpy.mock.calls];
      const combined = allCalls.map((c) => c.map(String).join(' ')).join('\n');
      expect(combined).not.toContain('sk-supersecret');
    } finally {
      logSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('resolves .env on Windows drive paths without prepending leading slash', async () => {
    const reader = fakeReader({ 'C:/repo/sub/.env': 'ANTHROPIC_API_KEY=sk-ant-123' }, 'C:/repo');
    const out = await resolveProviderKey(
      'ANTHROPIC_API_KEY',
      'C:/repo/sub',
      reader,
      async () => null,
    );
    expect(out?.value).toBe('sk-ant-123');
    expect(out?.sourcePath).toBe('C:/repo/sub/.env');
  });
});
