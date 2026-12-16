import { spawn } from 'node:child_process';

const DEFAULT_SERVICE = 'Miton Vault';
const CAPTURE_DAEMON_BEARER_KEY = 'miton:vault:auth-token:daemon:default';
const WINDOWS_VAULT_SCRIPT = `
param(
  [Parameter(Mandatory = $true)][ValidateSet('get', 'set', 'delete')][string]$Operation,
  [Parameter(Mandatory = $true)][string]$Service,
  [Parameter(Mandatory = $true)][string]$Account
)
$vault = New-Object Windows.Security.Credentials.PasswordVault
try {
  if ($Operation -eq 'set') {
    $secret = [Console]::In.ReadToEnd()
    try {
      $existing = $vault.Retrieve($Service, $Account)
      $vault.Remove($existing)
    } catch [System.Exception] {
      if ($_.Exception.HResult -ne -2147023728) { throw }
    }
    $credential = New-Object Windows.Security.Credentials.PasswordCredential(
      $Service,
      $Account,
      $secret
    )
    $vault.Add($credential)
    exit 0
  }
  $credential = $vault.Retrieve($Service, $Account)
  if ($Operation -eq 'delete') {
    $vault.Remove($credential)
    exit 0
  }
  $credential.RetrievePassword()
  [Console]::Out.Write($credential.Password)
} catch [System.Exception] {
  if ($_.Exception.HResult -eq -2147023728) {
    [Console]::Error.Write('credential not found')
    exit 44
  }
  throw
}
`.trim();

export interface CredentialCommand {
  file: string;
  args: string[];
  stdin?: string;
}

export interface CredentialCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface NodeVault {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<boolean>;
}

export interface NodeVaultOptions {
  platform?: NodeJS.Platform;
  service?: string;
  run?: (command: CredentialCommand) => Promise<CredentialCommandResult>;
}

export class NodeVaultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NodeVaultError';
  }
}

async function runCredentialCommand(command: CredentialCommand): Promise<CredentialCommandResult> {
  return await new Promise((resolve, reject) => {
    const child = spawn(command.file, command.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', (error) => {
      reject(
        new NodeVaultError(`Operating-system credential store is unavailable: ${error.message}`),
      );
    });
    child.on('close', (exitCode) => {
      resolve({
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
        exitCode: exitCode ?? 1,
      });
    });
    if (command.stdin !== undefined) {
      child.stdin.end(command.stdin);
    } else {
      child.stdin.end();
    }
  });
}

function validateName(name: string): void {
  if (name.trim().length === 0) {
    throw new NodeVaultError('Vault credential name must not be empty');
  }
}

function isMissing(result: CredentialCommandResult): boolean {
  const message = result.stderr.toLowerCase();
  return (
    result.exitCode === 44 ||
    (result.exitCode === 1 && result.stdout === '' && result.stderr === '') ||
    message.includes('could not be found') ||
    message.includes('not found') ||
    message.includes('no matching items')
  );
}

function commandFailure(
  operation: 'read' | 'write' | 'delete',
  result: CredentialCommandResult,
): NodeVaultError {
  const reason = result.stderr.trim() || `exit code ${result.exitCode}`;
  return new NodeVaultError(`Vault ${operation} failed: ${reason}`);
}

function macCommand(
  operation: 'get' | 'set' | 'delete',
  service: string,
  name: string,
  value?: string,
): CredentialCommand {
  if (operation === 'get') {
    return {
      file: '/usr/bin/security',
      args: ['find-generic-password', '-a', name, '-s', service, '-w'],
    };
  }
  if (operation === 'delete') {
    return {
      file: '/usr/bin/security',
      args: ['delete-generic-password', '-a', name, '-s', service],
    };
  }
  // The value travels over stdin to `security -i`, never on the argument
  // list, which every local process can read through `ps` (security audit
  // 2026-12-03, SEC-06). `-X` keeps it out of the interactive reader's
  // quoting rules.
  const hex = Buffer.from(value ?? '', 'utf8').toString('hex');
  return {
    file: '/usr/bin/security',
    args: ['-i'],
    stdin: `add-generic-password -U -a ${securityInteractiveArg(name)} -s ${securityInteractiveArg(service)} -X ${hex}\n`,
  };
}

/** Quote one argument for `security -i`; refuse what it cannot take literally. */
function securityInteractiveArg(value: string): string {
  if (value.length === 0 || /["\\\p{Cc}]/u.test(value)) {
    throw new NodeVaultError(
      'Vault credential names may not contain quotes, backslashes or control characters',
    );
  }
  return `"${value}"`;
}

function linuxCommand(
  operation: 'get' | 'set' | 'delete',
  service: string,
  name: string,
  value?: string,
): CredentialCommand {
  if (operation === 'get') {
    return {
      file: 'secret-tool',
      args: ['lookup', 'service', service, 'account', name],
    };
  }
  if (operation === 'delete') {
    return {
      file: 'secret-tool',
      args: ['clear', 'service', service, 'account', name],
    };
  }
  return {
    file: 'secret-tool',
    args: ['store', '--label', service, 'service', service, 'account', name],
    stdin: value,
  };
}

function escapePsString(str: string): string {
  return `'${str.replace(/'/g, "''")}'`;
}

function windowsCommand(
  operation: 'get' | 'set' | 'delete',
  service: string,
  name: string,
  value?: string,
): CredentialCommand {
  const script = `& {\n${WINDOWS_VAULT_SCRIPT}\n} -Operation ${escapePsString(operation)} -Service ${escapePsString(service)} -Account ${escapePsString(name)}`;
  return {
    file: 'powershell.exe',
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
    stdin: value,
  };
}

function buildCommand(
  platform: NodeJS.Platform,
  operation: 'get' | 'set' | 'delete',
  service: string,
  name: string,
  value?: string,
): CredentialCommand {
  switch (platform) {
    case 'darwin':
      return macCommand(operation, service, name, value);
    case 'linux':
      return linuxCommand(operation, service, name, value);
    case 'win32':
      return windowsCommand(operation, service, name, value);
    default:
      throw new NodeVaultError(
        `Unsupported operating system "${platform}"; no plaintext Vault fallback is permitted`,
      );
  }
}

/**
 * Creates the Node host's Vault adapter over the operating-system credential store.
 *
 * Values never fall back to environment variables or plaintext files. Linux
 * Secret Service and Windows Password Vault consume values from stdin. macOS's
 * `security` utility receives its command over stdin in interactive mode, with
 * the value in the binary-data (`-X`) form, so it never appears in argv.
 */
export function createNodeVault(options: NodeVaultOptions = {}): NodeVault {
  if (process.env.MITON_CAPTURE_PROFILE === '1') {
    const captureBearer = process.env.MITON_CAPTURE_DAEMON_BEARER;
    return {
      async get(name: string): Promise<string | null> {
        validateName(name);
        return name === CAPTURE_DAEMON_BEARER_KEY && captureBearer ? captureBearer : null;
      },
      async set(): Promise<void> {
        throw new NodeVaultError('The native capture Vault is read-only');
      },
      async delete(): Promise<boolean> {
        throw new NodeVaultError('The native capture Vault is read-only');
      },
    };
  }

  const platform = options.platform ?? process.platform;
  const service = options.service ?? DEFAULT_SERVICE;
  const run = options.run ?? runCredentialCommand;

  return {
    async get(name: string): Promise<string | null> {
      validateName(name);
      const result = await run(buildCommand(platform, 'get', service, name));
      if (result.exitCode !== 0) {
        if (isMissing(result)) return null;
        throw commandFailure('read', result);
      }
      return result.stdout.replace(/[\r\n]+$/, '');
    },

    async set(name: string, value: string): Promise<void> {
      validateName(name);
      if (value.length === 0) {
        throw new NodeVaultError('Vault credential value must not be empty');
      }
      const result = await run(buildCommand(platform, 'set', service, name, value));
      if (result.exitCode !== 0 || (platform === 'darwin' && result.stderr.includes('returned'))) {
        throw commandFailure('write', result);
      }
      if (platform === 'darwin') {
        // `security -i` can exit 0 when the command inside it failed, so the
        // write counts only once the stored value reads back.
        const readBack = await run(buildCommand(platform, 'get', service, name));
        if (readBack.exitCode !== 0 || readBack.stdout.replace(/[\r\n]+$/, '') !== value) {
          throw new NodeVaultError('Vault write failed: the stored value did not read back');
        }
      }
    },

    async delete(name: string): Promise<boolean> {
      validateName(name);
      const result = await run(buildCommand(platform, 'delete', service, name));
      if (result.exitCode !== 0) {
        if (isMissing(result)) return false;
        throw commandFailure('delete', result);
      }
      return true;
    },
  };
}
