/**
 * Read-only `.zeus/.credentials.yaml` resolver for per-project provider
 * credentials.
 *
 * Per ADR-0082 §4, the precedence is:
 *   1. Vault P (encrypted, per-user) — caller-supplied.
 *   2. .zeus/.credentials.yaml at CWD (project-local, gitignored by default)
 *   3. .zeus/.credentials.yaml at walk root (monorepo-local)
 *   4. process.env (system-wide)
 *
 * The loader is strictly read-only. Vault remains the only mutator. After a
 * successful OAuth flow, tokens are written under a project-scoped Vault key
 * (`vault://<provider>/<project-id>`); `OAuthBroker.setProjectScope()` flips
 * the precedence automatically. See `apps/desktop/src-tauri/src/commands/oauth.rs`
 * for the key derivation.
 */

import type { EnvFileReader } from './env';
import { joinPath } from './env';

/**
 * Canonical list of providers the credentials resolver recognises. Mirrors
 * ADR-0082 §4. Adding a provider here is a contract change.
 */
export const PROJECT_CREDENTIAL_PROVIDERS = [
  'github',
  'gitlab',
  'bitbucket',
  'linear',
  'notion',
  'figma',
] as const;

export type ProjectCredentialProvider = (typeof PROJECT_CREDENTIAL_PROVIDERS)[number];

export interface ProjectCredential {
  provider: ProjectCredentialProvider;
  token: string;
  account: string;
  /** Absolute path of the source file when source is `cwd-credentials` or `walk-root-credentials`. */
  sourcePath: string | null;
}

export type CredentialSource =
  'vault' | 'cwd-credentials' | 'walk-root-credentials' | 'process.env';

/**
 * Minimal YAML reader for the constrained shape defined in ADR-0082 §4:
 *   provider:
 *     token: <value>
 *     account: <value>
 *
 * Supports block style only (the documented shape). Does not parse flow
 * style, anchors, multi-line scalars, or other YAML features. Returns a flat
 * `provider → { token?, account? }` map.
 */
export function parseCredentialsYaml(
  raw: string,
): Record<string, Partial<{ token: string; account: string }>> {
  const out: Record<string, Partial<{ token: string; account: string }>> = {};
  const lines = raw.split(/\r?\n/);
  let currentProvider: string | null = null;
  let currentIndent = -1;

  for (const raw_line of lines) {
    const line = raw_line.replace(/\s+$/, '');
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    if (line.includes('\t')) {
      // Tabs are not allowed in the constrained shape — skip the line
      // rather than mis-parsing the indentation.
      continue;
    }

    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();

    if (trimmed.endsWith(':')) {
      // New top-level provider block. Validate the key shape — only
      // `<provider>` or `<provider>.<account>` is valid per ADR-0082 §4.
      // Anything else (e.g. a malformed `:::` line) is skipped so the
      // parser never accepts a bogus provider key.
      const candidate = trimmed.slice(0, -1).trim();
      const isValidKey =
        PROJECT_CREDENTIAL_PROVIDERS.includes(candidate as ProjectCredentialProvider) ||
        PROJECT_CREDENTIAL_PROVIDERS.some((p) => candidate.startsWith(`${p}.`));
      if (!isValidKey) continue;

      currentProvider = candidate;
      currentIndent = indent;
      if (!(currentProvider in out)) out[currentProvider] = {};
      continue;
    }

    // Inside a provider block: `<indent + 2>key: value`
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1 || currentProvider === null || indent <= currentIndent) continue;

    const key = trimmed.slice(0, colonIdx).trim();
    let value = trimmed.slice(colonIdx + 1).trim();

    // Strip surrounding quotes (single or double)
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    const bucket = out[currentProvider];
    if (bucket === undefined) continue;
    if (key === 'token') bucket.token = value;
    else if (key === 'account') bucket.account = value;
    // Unknown keys inside a provider block are silently ignored — forward
    // compatibility for future fields the resolver does not yet use.
  }

  return out;
}

/**
 * Read and parse a `.zeus/.credentials.yaml` file. Returns an empty map on
 * any read or parse failure — the resolver must never block on a missing or
 * malformed file.
 */
export async function readCredentialsFile(
  filePath: string,
  reader: EnvFileReader,
): Promise<Record<string, Partial<{ token: string; account: string }>>> {
  try {
    const content = await reader.readFile(filePath);
    return parseCredentialsYaml(content);
  } catch {
    return {};
  }
}

/**
 * Resolve a single provider credential by walking the precedence chain.
 *
 * `vaultGet` is the caller-supplied Vault resolver — typically `(name) => vault.get(name)`.
 * The Vault key shape is `<provider>` for the global scope and
 * `<provider>:<projectId>` for project-scoped keys. The caller is responsible
 * for picking the right key based on the active project scope.
 */
export async function resolveProjectCredential(
  provider: ProjectCredentialProvider,
  cwd: string,
  projectRoot: string | null,
  reader: EnvFileReader,
  vaultGet: (name: string) => Promise<string | null>,
): Promise<ProjectCredential | null> {
  // 1. Vault (highest precedence)
  try {
    const vaultToken = await vaultGet(provider);
    if (vaultToken !== null && vaultToken !== '') {
      return {
        provider,
        token: vaultToken,
        account: '',
        sourcePath: null,
      };
    }
  } catch {
    // Vault may not be available in test contexts; fall through.
  }

  // 2. CWD/.zeus/.credentials.yaml
  const normalisedCwd = cwd.replace(/\/+$/, '') || '/';
  const cwdCreds = joinPath(normalisedCwd, '.zeus', '.credentials.yaml');
  const cwdMap = await readCredentialsFile(cwdCreds, reader);
  const cwdEntry = cwdMap[provider];
  if (cwdEntry?.token !== undefined && cwdEntry.token !== '') {
    return {
      provider,
      token: cwdEntry.token,
      account: cwdEntry.account ?? '',
      sourcePath: cwdCreds,
    };
  }

  // 3. walk-root/.zeus/.credentials.yaml (monorepo-local)
  if (projectRoot !== null && projectRoot !== normalisedCwd) {
    const normalisedRoot = projectRoot.replace(/\/+$/, '') || '/';
    const rootCreds = joinPath(normalisedRoot, '.zeus', '.credentials.yaml');
    const rootMap = await readCredentialsFile(rootCreds, reader);
    const rootEntry = rootMap[provider];
    if (rootEntry?.token !== undefined && rootEntry.token !== '') {
      return {
        provider,
        token: rootEntry.token,
        account: rootEntry.account ?? '',
        sourcePath: rootCreds,
      };
    }
  }

  // 4. process.env fallback (last resort). Conventional env var name is the
  // provider in uppercase + `_TOKEN`, e.g. GITHUB_TOKEN, GITLAB_TOKEN.
  const envName = `${provider.toUpperCase()}_TOKEN`;
  const procValue = process.env[envName];
  if (procValue !== undefined && procValue !== '') {
    return {
      provider,
      token: procValue,
      account: '',
      sourcePath: null,
    };
  }

  return null;
}

/**
 * Resolve every credential that has a value in the precedence chain. Used by
 * the `credential-status` Tauri command (Phase 14.1.3) to report the resolved
 * precedence per provider per project.
 */
export async function resolveAllProjectCredentials(
  cwd: string,
  projectRoot: string | null,
  reader: EnvFileReader,
  vaultGet: (name: string) => Promise<string | null>,
): Promise<Array<ProjectCredential & { source: CredentialSource }>> {
  const out: Array<ProjectCredential & { source: CredentialSource }> = [];
  for (const provider of PROJECT_CREDENTIAL_PROVIDERS) {
    const cred = await resolveProjectCredential(provider, cwd, projectRoot, reader, vaultGet);
    if (cred === null) continue;

    let source: CredentialSource;
    if (cred.sourcePath === null && cred.account === '') source = 'vault';
    else if (cred.sourcePath === null) source = 'process.env';
    else if (cred.sourcePath.includes(`${cwd.replace(/\/+$/, '') || '/'}/.zeus/`)) {
      source = 'cwd-credentials';
    } else source = 'walk-root-credentials';

    out.push({ ...cred, source });
  }
  return out;
}

/**
 * Account-switching support: when a `.zeus/.credentials.yaml` file lists the
 * same provider more than once — either as the default `github:` block or
 * as a named `github.<account>:` block — this helper picks the active
 * account. The named block pattern lets one repo hold credentials for two
 * GitHub accounts without conflict:
 *
 *   github:
 *     token: ghp_work
 *     account: work
 *   github.personal:
 *     token: ghp_personal
 *     account: personal
 *
 * Preference order:
 *   1. Named match: a top-level key equal to `<provider>.<preferredAccount>`.
 *   2. Exact match: a top-level key equal to `<provider>` (the default).
 *   3. First non-empty entry whose key starts with `<provider>.`.
 */
export function pickAccountForProvider(
  entries: Record<string, Partial<{ token: string; account: string }>>,
  provider: ProjectCredentialProvider,
  preferredAccount?: string,
): { token: string; account: string } | null {
  const namedKey = preferredAccount !== undefined ? `${provider}.${preferredAccount}` : null;
  const prefix = `${provider}.`;

  // 1. Named match — wins over the default when an account is explicitly requested
  if (namedKey !== null) {
    const named = entries[namedKey];
    if (named?.token !== undefined && named.token !== '') {
      return { token: named.token, account: named.account ?? '' };
    }
  }

  // 2. Default match: <provider>
  const exact = entries[provider];
  if (exact?.token !== undefined && exact.token !== '') {
    return { token: exact.token, account: exact.account ?? '' };
  }

  // 3. First prefixed match — any <provider>.<account> entry
  for (const [key, val] of Object.entries(entries)) {
    if (key === provider) continue;
    if (!key.startsWith(prefix)) continue;
    if (val.token !== undefined && val.token !== '') {
      return { token: val.token, account: val.account ?? '' };
    }
  }

  return null;
}
