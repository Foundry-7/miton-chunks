/**
 * Read-only `.env` resolver for provider API keys.
 *
 * Per ADR-0082 §3, the precedence for provider keys is:
 *   1. Vault (encrypted, per-user) — caller-supplied; this module only handles 2–4.
 *   2. process.env (system-wide)
 *   3. CWD/.env (project-local, gitignored by default)
 *   4. walk-root/.env (monorepo-local — walked up to .git root or filesystem root)
 *
 * The loader is strictly read-only. Vault remains the only mutator. Resolved
 * values are never logged; only the key name and source file are surfaced.
 * Aegis (ADR-0026) redaction is enforced by the caller for any value passed
 * into Tauri IPC.
 */

/**
 * Canonical list of provider keys the resolver recognises. Mirrors the set
 * documented in ADR-0082 §3. Adding a new key here is a contract change.
 */
export const PROVIDER_KEY_NAMES = [
  'OPENROUTER_API_KEY',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'GOOGLE_API_KEY',
  'MISTRAL_API_KEY',
  'GROQ_API_KEY',
  'COHERE_API_KEY',
] as const;

export type ProviderKeyName = (typeof PROVIDER_KEY_NAMES)[number];

/**
 * Interface for reading text files and walking up to a git root. Mirrors the
 * shape of `tauriWalkReader.ts` but kept local to the vault package so the
 * resolver can be unit-tested without a Tauri runtime.
 */
export interface EnvFileReader {
  /** Read a file's text content; throw if the file is missing or unreadable. */
  readFile(filePath: string): Promise<string>;
  /** Walk up from `cwd` to find the git root; return null if none. */
  findGitRoot(cwd: string): Promise<string | null>;
}

export type EnvSource = 'vault' | 'process.env' | 'cwd-dotenv' | 'walk-root-dotenv';

export interface ResolvedKey {
  name: ProviderKeyName;
  value: string;
  source: EnvSource;
  /** Absolute path of the source file when source is `cwd-dotenv` or `walk-root-dotenv`. */
  sourcePath: string | null;
}

/**
 * Normalise an absolute path, stripping trailing separators and collapsing
 * double slashes. Inlined rather than importing `path.posix` because this
 * package ships in the Tauri webview bundle (see memorystore/walk.ts for the
 * same rationale).
 */
function joinPath(...parts: string[]): string {
  const filtered = parts.map((p) => p.replace(/\\/g, '/')).filter((p) => p.length > 0);
  if (filtered.length === 0) return '';
  const first = filtered[0] ?? '';
  const isWindowsDrive = /^[a-zA-Z]:/.test(first);
  let out = first.startsWith('/') || isWindowsDrive ? first : `/${first}`;
  for (let i = 1; i < filtered.length; i++) {
    const segment = filtered[i];
    if (segment === undefined) continue;
    if (segment.startsWith('/') || /^[a-zA-Z]:/.test(segment)) {
      out = segment;
    } else {
      out = out.endsWith('/') ? `${out}${segment}` : `${out}/${segment}`;
    }
  }
  return out;
}

function dirname(p: string): string {
  const normalized = p.replace(/\\/g, '/');
  if (normalized === '/' || normalized === '') return '/';
  if (/^[a-zA-Z]:\/?$/.test(normalized)) return normalized;
  const trimmed = normalized.replace(/\/+$/, '');
  const idx = trimmed.lastIndexOf('/');
  if (idx === -1) {
    return /^[a-zA-Z]:/.test(trimmed) ? `${trimmed}/` : '/';
  }
  if (idx === 0) return '/';
  const parent = trimmed.slice(0, idx);
  if (/^[a-zA-Z]:$/.test(parent)) return `${parent}/`;
  return parent;
}

/**
 * Parse the contents of a `.env` file into a flat key/value map.
 *
 * Supports:
 *   - `KEY=value`
 *   - `KEY="quoted value"`
 *   - `KEY='single-quoted value'`
 *   - blank lines and `#` comment lines
 *
 * Does NOT support multi-line values or variable expansion (`$OTHER_KEY`).
 * Malformed lines are skipped silently rather than throwing — the resolver
 * must never block a session start on a bad `.env` file.
 */
export function parseEnvFile(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;

    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;

    const key = trimmed.slice(0, eq).trim();
    const rawValue = trimmed.slice(eq + 1).trim();

    // Track whether the original was quoted so we don't strip an inline `#`
    // comment from inside the quotes.
    const isQuoted =
      (rawValue.startsWith('"') && rawValue.endsWith('"')) ||
      (rawValue.startsWith("'") && rawValue.endsWith("'"));

    let value = isQuoted ? rawValue.slice(1, -1) : rawValue;

    // Skip inline `#` comment only for unquoted values
    if (!isQuoted) {
      const hashIdx = value.indexOf(' #');
      if (hashIdx !== -1) value = value.slice(0, hashIdx).trim();
    }

    if (key.length === 0) continue;
    out[key] = value;
  }
  return out;
}

/**
 * Read and parse a `.env` file. Returns an empty map on any read or parse
 * failure — the resolver must never throw on a missing or malformed file.
 */
export async function readEnvFile(
  filePath: string,
  reader: EnvFileReader,
): Promise<Record<string, string>> {
  try {
    const content = await reader.readFile(filePath);
    return parseEnvFile(content);
  } catch {
    return {};
  }
}

/**
 * Resolve a single provider key by walking the precedence chain.
 *
 * `vaultGet` is the caller-supplied Vault resolver — typically `(name) => vault.get(name)`.
 * Pass-through shape lets the resolver be unit-tested without instantiating
 * a Tauri invoke.
 *
 * Returns `null` if no source provides a value. Source path is included for
 * diagnostics; the value itself is the resolved key string.
 */
export async function resolveProviderKey(
  name: ProviderKeyName,
  cwd: string,
  reader: EnvFileReader,
  vaultGet: (name: string) => Promise<string | null>,
): Promise<ResolvedKey | null> {
  // 1. Vault (highest precedence)
  try {
    const vaultValue = await vaultGet(name);
    if (vaultValue !== null && vaultValue !== '') {
      return { name, value: vaultValue, source: 'vault', sourcePath: null };
    }
  } catch {
    // Vault may not be available in test contexts; fall through to process.env
  }

  // 2. process.env
  const procValue = process.env[name];
  if (procValue !== undefined && procValue !== '') {
    return { name, value: procValue, source: 'process.env', sourcePath: null };
  }

  // 3. CWD/.env
  const cwdDotenv = joinPath(cwd.replace(/\/+$/, '') || '/', '.env');
  const cwdMap = await readEnvFile(cwdDotenv, reader);
  if (name in cwdMap && cwdMap[name] !== '') {
    return { name, value: cwdMap[name] ?? '', source: 'cwd-dotenv', sourcePath: cwdDotenv };
  }

  // 4. walk-root/.env (monorepo-local)
  const normalisedCwd = cwd.replace(/\/+$/, '') || '/';
  let walkRoot: string;
  try {
    const gitRoot = await reader.findGitRoot(normalisedCwd);
    walkRoot = gitRoot !== null && gitRoot !== '' ? gitRoot.replace(/\/+$/, '') || '/' : '/';
  } catch {
    walkRoot = '/';
  }

  if (walkRoot !== normalisedCwd) {
    const rootDotenv = joinPath(walkRoot, '.env');
    const rootMap = await readEnvFile(rootDotenv, reader);
    if (name in rootMap && rootMap[name] !== '') {
      return {
        name,
        value: rootMap[name] ?? '',
        source: 'walk-root-dotenv',
        sourcePath: rootDotenv,
      };
    }
  }

  return null;
}

export { dirname, joinPath };
