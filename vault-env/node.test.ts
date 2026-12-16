import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNodeVault, type CredentialCommand, type CredentialCommandResult } from './node';

function commandResult(stdout = '', stderr = '', exitCode = 0): CredentialCommandResult {
  return { stdout, stderr, exitCode };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('createNodeVault', () => {
  it('should send macOS secrets over stdin, never argv (SEC-06)', async () => {
    const commands: CredentialCommand[] = [];
    const vault = createNodeVault({
      platform: 'darwin',
      run: async (command) => {
        commands.push(command);
        return command.args.includes('find-generic-password')
          ? commandResult('secret-value\n')
          : commandResult();
      },
    });

    await vault.set('vault:oauth:github', 'secret-value');

    expect(commands).toHaveLength(2);
    expect(commands[0]?.file).toBe('/usr/bin/security');
    expect(commands[0]?.args).toEqual(['-i']);
    const hex = Buffer.from('secret-value', 'utf8').toString('hex');
    expect(commands[0]?.stdin).toBe(
      `add-generic-password -U -a "vault:oauth:github" -s "Miton Vault" -X ${hex}\n`,
    );
    expect(commands[0]?.stdin).not.toContain('secret-value');
    expect(commands[1]?.args).toContain('find-generic-password');
  });

  it('should fail a macOS write that does not read back', async () => {
    const vault = createNodeVault({
      platform: 'darwin',
      run: async (command) =>
        command.args.includes('find-generic-password')
          ? commandResult('', 'The specified item could not be found', 44)
          : commandResult(),
    });

    await expect(vault.set('vault:oauth:github', 'secret-value')).rejects.toThrow(
      'did not read back',
    );
  });

  it('should refuse macOS names the interactive reader cannot take literally', async () => {
    const vault = createNodeVault({ platform: 'darwin', run: async () => commandResult() });
    await expect(vault.set('bad"name', 'secret-value')).rejects.toThrow('may not contain');
  });

  it('should return a stored macOS credential', async () => {
    const vault = createNodeVault({
      platform: 'darwin',
      run: async () => commandResult('stored-secret\n'),
    });

    await expect(vault.get('daemon:default')).resolves.toBe('stored-secret');
  });

  it('should treat a missing Linux credential as absent', async () => {
    const vault = createNodeVault({
      platform: 'linux',
      run: async () => commandResult('', 'The specified item could not be found', 1),
    });

    await expect(vault.get('missing')).resolves.toBeNull();
  });

  it('should treat secret-tool silent exit code 1 as absent', async () => {
    const vault = createNodeVault({
      platform: 'linux',
      run: async () => commandResult('', '', 1),
    });

    await expect(vault.get('missing')).resolves.toBeNull();
  });

  it('should use the Windows credential vault without placing a secret in argv', async () => {
    const commands: CredentialCommand[] = [];
    const vault = createNodeVault({
      platform: 'win32',
      run: async (command) => {
        commands.push(command);
        return commandResult();
      },
    });

    await vault.set('vault:oauth:google', 'windows-secret');

    expect(commands[0]?.file).toBe('powershell.exe');
    expect(commands[0]?.args.join(' ')).not.toContain('windows-secret');
    expect(commands[0]?.stdin).toBe('windows-secret');
  });

  it('should reject unsupported platforms without a plaintext fallback', async () => {
    const vault = createNodeVault({
      platform: 'aix',
      run: async () => commandResult(),
    });

    await expect(vault.get('key')).rejects.toThrow('Unsupported operating system');
  });

  it('limits the temporary capture Vault to its in-memory daemon bearer', async () => {
    const run = vi.fn(async () => commandResult());
    vi.stubEnv('MITON_CAPTURE_PROFILE', '1');
    vi.stubEnv('MITON_CAPTURE_DAEMON_BEARER', 'temporary-capture-bearer-token');
    const vault = createNodeVault({ platform: 'darwin', run });

    await expect(vault.get('miton:vault:auth-token:daemon:default')).resolves.toBe(
      'temporary-capture-bearer-token',
    );
    await expect(vault.get('vault:provider:openrouter')).resolves.toBeNull();
    await expect(vault.set('vault:provider:openrouter', 'provider-secret')).rejects.toThrow(
      'read-only',
    );
    await expect(vault.delete('miton:vault:auth-token:daemon:default')).rejects.toThrow(
      'read-only',
    );
    expect(run).not.toHaveBeenCalled();
  });
});
