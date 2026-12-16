#!/usr/bin/env node
/**
 * Local gate suite — the agent's CI.
 *
 * ADR-0068 §"Option A — pure local agent CI". Run before every push.
 * The agent fixes on red, re-runs, then pushes on green.
 * No Cloudflare, no daemon, and no hosted gate beyond ADR-0068's two scoped
 * workflow exceptions (`companion-web-lock.yml`, and the trimmed `push-ci.yml`
 * that borrows this suite's affected-test contract via `--unit-only`).
 *
 * Usage:
 *   node scripts/gate-suite.mjs
 *   node scripts/gate-suite.mjs --dry                 print plan, skip work
 *   node scripts/gate-suite.mjs --rust-only           skip TS gates
 *   node scripts/gate-suite.mjs --ts-only             skip Rust gates
 *   node scripts/gate-suite.mjs --unit-only           only the TS unit-test gate
 *                                                    (the trimmed CI job's tests
 *                                                    cell; skips Rust entirely)
 *   node scripts/gate-suite.mjs --affected            turbo typecheck/test for
 *                                                    packages changed since base;
 *                                                    skip Rust / Signature UI when
 *                                                    their paths are untouched
 *   node scripts/gate-suite.mjs --full                force full turbo + visual
 *                                                    + Rust (overrides
 *                                                    --affected / smart-skip;
 *                                                    bundle budgets still skip)
 *   node scripts/gate-suite.mjs --force-signature-ui  always run visual + e2e smoke
 *   node scripts/gate-suite.mjs --no-browser          skip Playwright gates (sandbox env)
 *   node scripts/gate-suite.mjs --continue            run all gates for diagnostics
 *   node scripts/gate-suite.mjs --pre-push            read Git push tuples from stdin
 *   node scripts/gate-suite.mjs --base=origin/main    diff / turbo base ref
 *
 * Env:
 *   MITON_GATE_FULL=1       same as --full
 *   MITON_GATE_AFFECTED=1   same as --affected
 *   MITON_GATE_UNIT_ONLY=1  same as --unit-only
 *   MITON_GATE_CONTINUE=1   same as --continue
 *   MITON_GATE_BASE=ref     same as --base=
 *
 * Exit codes:
 *   0 — all gates passed
 *   1 — one or more gates failed
 *   2 — invocation error (missing tool, missing lockfile, etc.)
 */

import {
  computeUiFingerprint,
  evaluateVisualAttestation,
  readVisualAttestation,
} from './visual-attestation.mjs';
import { requiredVisualCells } from './visual-specimens.mjs';
import { evaluateSuiteDurations, matchesReferenceHost } from './suite-duration-budget.mjs';
import { execFile, exec, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { createReadStream } from 'node:fs';
import { lstat, readlink } from 'node:fs/promises';
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { cpus, homedir, release as osRelease, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(__dirname, '..');
const CARGO_DIR = resolve(ROOT, 'apps/desktop/src-tauri');

const GATE_TIMEOUT_MS = 5 * 60 * 1000;
// GitHub's 2026-11-09 affected push job exhausted the 18-minute cap while its
// workspace test process was still active; the enclosing workflow allows 45
// minutes. Keep fast gates bounded at five minutes, while allowing this suite
// 30 minutes of headroom and leaving the hosted job time to report the result.
const WORKSPACE_TEST_TIMEOUT_MS = 30 * 60 * 1000;
// Cold all-target Clippy exceeded the generic five-minute timeout under the
// same concurrent workspace load, then passed in 19 seconds once dependencies
// were warm. Give this whole-target compile its own bounded window.
const CARGO_CLIPPY_TIMEOUT_MS = 15 * 60 * 1000;
// Desktop behavioural smoke outgrew the five-minute gate cap once the plan
// flows joined the suite. The authoritative visual matrix moved to Linux
// post-push; keep a bounded local window for the remaining browser journey.
const UI_GATE_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_BUFFER = 20 * 1024 * 1024;

/** Relative path under the repo root for the durable gate status snapshot. */
export const GATE_STATUS_RELATIVE_PATH = '.miton/cache/gate-status.json';

/**
 * Split `git ls-files -z` output into repo-relative paths.
 *
 * @param {string} stdout
 * @returns {string[]}
 */
export function parseGitPathList(stdout) {
  return stdout.split('\0').filter((entry) => entry.length > 0);
}

const OBJECT_ID_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

/** @param {string} value */
export function isZeroObjectId(value) {
  return OBJECT_ID_PATTERN.test(value) && /^0+$/.test(value);
}

/**
 * Parse the `<local ref> <local SHA> <remote ref> <remote SHA>` records Git
 * writes to the pre-push hook's stdin. A zero local SHA is a ref deletion and
 * is retained so callers can distinguish deletion-only pushes from no input.
 *
 * @param {string} stdin
 */
export function parsePrePushTuples(stdin) {
  /** @type {Array<{ localRef: string; localSha: string; remoteRef: string; remoteSha: string }>} */
  const tuples = [];
  const lines = stdin.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]?.trim() ?? '';
    if (!line) continue;
    const fields = line.split(/\s+/);
    if (fields.length !== 4 || fields.some((field) => field.length === 0)) {
      throw new Error(`pre-push line ${index + 1} must contain four fields`);
    }
    const [localRef, localSha, remoteRef, remoteSha] =
      /** @type {[string, string, string, string]} */ (fields);
    if (!OBJECT_ID_PATTERN.test(localSha) || !OBJECT_ID_PATTERN.test(remoteSha)) {
      throw new Error(`pre-push line ${index + 1} contains an invalid object id`);
    }
    if (localSha.length !== remoteSha.length) {
      throw new Error(`pre-push line ${index + 1} object ids must have the same length`);
    }
    tuples.push({ localRef, localSha, remoteRef, remoteSha });
  }
  if (tuples.length === 0) {
    throw new Error('No pre-push ref updates were provided on stdin');
  }
  return tuples;
}

/**
 * @param {ReturnType<typeof parsePrePushTuples>} tuples
 */
export function selectPrePushUpdates(tuples) {
  return tuples.filter((tuple) => !isZeroObjectId(tuple.localSha));
}

/**
 * Push attestation covers tracked bytes only. Untracked and ignored files are
 * not part of a ref update; non-ignored untracked files remain in the Gitleaks
 * worktree scan so allowing them cannot hide a local credential.
 */
export const PRE_PUSH_UNTRACKED_POLICY =
  'Untracked and ignored files are allowed because they are not pushed; non-ignored untracked files are still included in the Gitleaks secret scan.';

/**
 * Verify that the commit being pushed is the checked-out HEAD and that every
 * tracked path matches the index/HEAD. Dry runs still verify HEAD but may plan
 * against a dirty checkout without attesting it.
 *
 * @param {string} repoRoot
 * @param {string} localSha
 * @param {{ requireClean?: boolean }} [options]
 */
export async function assertPushAttestation(repoRoot, localSha, options = {}) {
  const gitOptions = {
    cwd: repoRoot,
    encoding: /** @type {const} */ ('utf8'),
    maxBuffer: MAX_BUFFER,
    env: withoutGitRepoEnv(process.env),
  };
  const { stdout: headOutput } = await execFileAsync('git', ['rev-parse', 'HEAD'], gitOptions);
  const headSha = headOutput.trim();
  if (headSha.toLowerCase() !== localSha.toLowerCase()) {
    throw new Error(
      `Pre-push local SHA ${localSha} does not match HEAD ${headSha}; check out the exact revision before pushing.`,
    );
  }
  if (options.requireClean !== false) {
    const { stdout: status } = await execFileAsync(
      'git',
      ['status', '--porcelain=v1', '-z', '--untracked-files=no'],
      gitOptions,
    );
    if (status.length > 0) {
      throw new Error(
        `The tracked worktree is dirty; commit or stash tracked changes before push attestation. ${PRE_PUSH_UNTRACKED_POLICY}`,
      );
    }
    // Git status/diff may trust assume-unchanged or skip-worktree index flags
    // instead of reading the bytes. Such a checkout cannot prove it matches the
    // pushed SHA, even when porcelain reports it as clean.
    const { stdout: indexed } = await execFileAsync('git', ['ls-files', '-v', '-z'], gitOptions);
    const masksTrackedBytes = parseGitPathList(indexed).some(
      (entry) => /^[a-z]/.test(entry) || entry.startsWith('S'),
    );
    if (masksTrackedBytes) {
      throw new Error(
        'The tracked worktree cannot be attested while assume-unchanged or skip-worktree index flags hide tracked paths.',
      );
    }
  }
  return headSha;
}

/**
 * Resolve Git's empty tree without relying on a platform-specific /dev/null.
 * @returns {Promise<string>}
 */
async function resolveEmptyTree(repoRoot) {
  return new Promise((resolveTree, rejectTree) => {
    const child = spawn('git', ['hash-object', '-t', 'tree', '--stdin'], {
      cwd: repoRoot,
      env: withoutGitRepoEnv(process.env),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', rejectTree);
    child.on('close', (code) => {
      if (code === 0) resolveTree(stdout.trim());
      else rejectTree(new Error(`Could not resolve Git's empty tree: ${stderr.trim()}`));
    });
    child.stdin.end();
  });
}

/**
 * Resolve the baseline for a brand-new remote ref (zero remote SHA).
 * Prefer the merge-base with `origin/main` when available so new feature
 * branches only diff and secret-scan their unpushed commits rather than all
 * historical commits and every file in the repository.
 *
 * @param {string} repoRoot
 * @param {string} localSha
 * @returns {Promise<{ commit: string; isMergeBase: boolean }>}
 */
async function resolveNewRefBase(repoRoot, localSha) {
  const gitOptions = {
    cwd: repoRoot,
    encoding: /** @type {const} */ ('utf8'),
    maxBuffer: MAX_BUFFER,
    env: withoutGitRepoEnv(process.env),
  };
  try {
    await execFileAsync('git', ['rev-parse', '--verify', 'origin/main^{commit}'], gitOptions);
    const { stdout } = await execFileAsync(
      'git',
      ['merge-base', localSha, 'origin/main'],
      gitOptions,
    );
    const mergeBase = stdout.trim();
    if (mergeBase) return { commit: mergeBase, isMergeBase: true };
  } catch {
    /* fall back to empty tree when no origin/main baseline exists */
  }
  return { commit: await resolveEmptyTree(repoRoot), isMergeBase: false };
}

/**
 * List the exact payload between a remote base and local SHA. New refs compare
 * against `origin/main`'s merge-base when present, falling back to Git's empty
 * tree. NUL delimiting preserves newlines in filenames and --no-renames
 * reports both sides of a rename.
 *
 * @param {string} repoRoot
 * @param {string} localSha
 * @param {string} remoteSha
 */
export async function listPushChangedPaths(repoRoot, localSha, remoteSha) {
  const from = isZeroObjectId(remoteSha)
    ? (await resolveNewRefBase(repoRoot, localSha)).commit
    : remoteSha;
  const { stdout } = await execFileAsync(
    'git',
    ['diff', '--name-only', '-z', '--no-renames', from, localSha, '--'],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER,
      env: withoutGitRepoEnv(process.env),
    },
  );
  return parseGitPathList(stdout).map((path) => path.replaceAll('\\', '/'));
}

/**
 * Resolve every non-deletion push tuple to its exact diff scope. A worktree
 * can attest only one local SHA, so a multi-ref push with differing local SHAs
 * fails closed instead of silently gating HEAD for another ref.
 *
 * @param {string} repoRoot
 * @param {ReturnType<typeof parsePrePushTuples>} tuples
 * @param {{ requireClean?: boolean }} [options]
 */
export async function resolvePrePushScopes(repoRoot, tuples, options = {}) {
  const updates = selectPrePushUpdates(tuples);
  if (updates.length === 0) return [];
  const localShas = new Set(updates.map((tuple) => tuple.localSha.toLowerCase()));
  if (localShas.size > 1) {
    throw new Error(
      'A pre-push worktree can attest only one local SHA; push refs pointing at different commits in separate runs.',
    );
  }
  const localSha = updates[0]?.localSha ?? '';
  await assertPushAttestation(repoRoot, localSha, options);
  /** @type {Array<ReturnType<typeof parsePrePushTuples>[number] & { changedPaths: string[]; resolvedBase: string | null }>} */
  const scopes = [];
  for (const tuple of updates) {
    let resolvedBase = null;
    if (!isZeroObjectId(tuple.remoteSha)) {
      await execFileAsync('git', ['rev-parse', '--verify', `${tuple.remoteSha}^{commit}`], {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: MAX_BUFFER,
        env: withoutGitRepoEnv(process.env),
      });
    } else {
      const baseInfo = await resolveNewRefBase(repoRoot, tuple.localSha);
      if (baseInfo.isMergeBase) resolvedBase = baseInfo.commit;
    }
    scopes.push({
      ...tuple,
      resolvedBase,
      changedPaths: await listPushChangedPaths(repoRoot, tuple.localSha, tuple.remoteSha),
    });
  }
  return scopes;
}

/**
 * Fingerprint the checked-out revision, index, tracked file bytes and every
 * non-ignored untracked file. Ignored build outputs and gate status files are
 * deliberately outside the input tree. Diff bytes are streamed rather than
 * stored or printed, including when the checkout contains sensitive edits.
 *
 * @param {string} repoRoot
 * @returns {Promise<string>}
 */
export async function captureWorktreeFingerprint(repoRoot) {
  const hash = createHash('sha256');
  const git = (args) =>
    new Promise((resolveGit, rejectGit) => {
      const child = spawn('git', args, { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'] });
      let output = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => {
        output += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });
      child.on('error', rejectGit);
      child.on('close', (code) =>
        code === 0
          ? resolveGit(output)
          : rejectGit(new Error(`git ${args[0]} failed: ${stderr.trim()}`)),
      );
    });
  const streamDiff = (args) =>
    new Promise((resolveDiff, rejectDiff) => {
      const child = spawn('git', args, { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      child.stdout.on('data', (chunk) => hash.update(chunk));
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });
      child.on('error', rejectDiff);
      child.on('close', (code) =>
        code === 0 ? resolveDiff() : rejectDiff(new Error(`git diff failed: ${stderr.trim()}`)),
      );
    });
  hash.update('HEAD\0').update(await git(['rev-parse', 'HEAD']));
  hash.update('branch\0').update(await git(['rev-parse', '--abbrev-ref', 'HEAD']));
  hash
    .update('status\0')
    .update(await git(['status', '--porcelain=v1', '-z', '--untracked-files=all']));
  hash.update('index diff\0');
  await streamDiff([
    'diff',
    '--cached',
    '--no-ext-diff',
    '--no-textconv',
    '--binary',
    'HEAD',
    '--',
  ]);
  const tracked = new Set(parseGitPathList(await git(['ls-files', '--cached', '-z'])));
  const untracked = parseGitPathList(
    await git(['ls-files', '--others', '--exclude-standard', '-z']),
  );
  const files = [...new Set([...tracked, ...untracked])].sort();
  for (const file of files) {
    const absolute = join(repoRoot, file);
    let stat;
    try {
      stat = await lstat(absolute);
    } catch (cause) {
      if (
        cause &&
        typeof cause === 'object' &&
        'code' in cause &&
        cause.code === 'ENOENT' &&
        tracked.has(file)
      ) {
        hash.update('missing\0').update(JSON.stringify(file));
        continue;
      }
      throw cause;
    }
    hash.update('path\0').update(JSON.stringify([file, stat.mode]));
    if (stat.isSymbolicLink()) {
      hash.update('symlink\0').update(await readlink(absolute));
    } else if (stat.isFile()) {
      const fileHash = createHash('sha256');
      for await (const chunk of createReadStream(absolute)) fileHash.update(chunk);
      hash.update('file\0').update(fileHash.digest());
    } else {
      throw new Error(`Unsupported worktree input type: ${file}`);
    }
  }
  return hash.digest('hex');
}

/** Reject a result if the checkout no longer matches its initial inputs. */
export async function assertWorktreeQuiescent(repoRoot, startFingerprint) {
  if ((await captureWorktreeFingerprint(repoRoot)) !== startFingerprint) {
    throw new Error(
      'The worktree changed during the gate suite; discard this result and rerun on a quiet checkout.',
    );
  }
}

/** Keep bounded diagnostic tails, where test failures and process errors appear. */
export function gateFailureDetail(cause) {
  const value = cause && typeof cause === 'object' ? cause : {};
  const rawStdout = 'stdout' in value ? String(value.stdout ?? '') : '';
  // Parallel Turbo tasks can print thousands of successful lines after the
  // failed package. Keep failure context as well as the tail, stripping ANSI
  // only for matching so coloured Vitest failure markers are recognised.
  const rawStderr = 'stderr' in value ? String(value.stderr ?? '') : '';
  const lines = `${rawStdout}\n${rawStderr}`.split('\n');
  const selected = new Set();
  for (let i = 0; i < lines.length; i += 1) {
    const plain = lines[i].replace(/\u001b\[[0-9;]*m/g, '');
    if (/\bFAIL(?:ED)?\b|AssertionError|Test timed out|Unhandled Error/.test(plain)) {
      for (let j = Math.max(0, i - 2); j <= Math.min(lines.length - 1, i + 12); j += 1)
        selected.add(j);
    }
  }
  const failureContext = [...selected]
    .map((index) => lines[index])
    .join('\n')
    .slice(0, 5000);
  const stdout = [failureContext, rawStdout.trim().slice(-2000)].filter(Boolean).join('\n');
  const stderr = rawStderr.trim().slice(-1200);
  return (
    [stdout, stderr].filter(Boolean).join('\n') ||
    (cause instanceof Error ? cause.message : String(cause))
  );
}

/**
 * Point a scan directory at the files Git would accept. Gitignored paths are
 * omitted by the caller, so a local `.env` or dependency cache is not a push
 * blocker, while a tracked or untracked source file still is.
 *
 * @param {string} repoRoot
 * @param {readonly string[]} relativeFiles
 * @param {string} dest
 */
export function materialiseSecretScanRoot(repoRoot, relativeFiles, dest) {
  for (const relativeFile of relativeFiles) {
    if (
      relativeFile.length === 0 ||
      relativeFile.startsWith('/') ||
      relativeFile.split('/').includes('..')
    ) {
      continue;
    }
    const target = join(repoRoot, relativeFile);
    if (!existsSync(target)) continue;
    const link = join(dest, relativeFile);
    mkdirSync(dirname(link), { recursive: true });
    // A hard link keeps the scan path relative, so the allowlist matches.
    // Copy when the temp directory is on another volume.
    try {
      linkSync(target, link);
    } catch {
      copyFileSync(target, link);
    }
  }
}

/**
 * @param {string[]} args
 * @param {string} cwd
 * @param {NodeJS.ProcessEnv} env
 */
async function runGitleaks(args, cwd, env) {
  try {
    await execFileAsync('gitleaks', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER,
      timeout: GATE_TIMEOUT_MS,
      env,
    });
  } catch (cause) {
    const stderr =
      cause && typeof cause === 'object' && 'stderr' in cause
        ? String(cause.stderr).slice(0, 2000)
        : '';
    const stdout =
      cause && typeof cause === 'object' && 'stdout' in cause
        ? String(cause.stdout).slice(0, 2000)
        : '';
    const msg = cause instanceof Error ? cause.message : String(cause);
    throw new Error(stderr || stdout || msg);
  }
}

/**
 * Scan one commit range and the files Git would accept. Kept as the direct-run
 * API; pre-push uses the multi-range form below.
 *
 * @param {string} root
 * @param {string} base
 * @param {NodeJS.ProcessEnv} env
 * @param {string} [head]
 */
export async function scanPushSecrets(root, base, env, head = 'HEAD') {
  await scanPushSecretRanges(root, [{ base, head }], env);
}

/**
 * Scan every exact range supplied by Git, then the committable worktree once.
 *
 * @param {string} root
 * @param {ReadonlyArray<{ base: string; head: string; resolvedBase?: string | null }>} ranges
 * @param {NodeJS.ProcessEnv} env
 */
export async function scanPushSecretRanges(root, ranges, env) {
  if (ranges.length === 0) throw new Error('No commit ranges were supplied for the secret scan');
  const config = join(root, '.gitleaks.toml');
  const uniqueRanges = [
    ...new Map(
      ranges.map((range) => [
        JSON.stringify([range.base, range.head, range.resolvedBase ?? null]),
        range,
      ]),
    ).values(),
  ];
  for (const range of uniqueRanges) {
    const logOpts = isZeroObjectId(range.base)
      ? range.resolvedBase
        ? `${range.resolvedBase}..${range.head}`
        : range.head
      : `${range.base}..${range.head}`;
    await runGitleaks(
      ['detect', '--source', root, '--config', config, '--redact=100', `--log-opts=${logOpts}`],
      root,
      env,
    );
  }
  const { stdout } = await execFileAsync(
    'git',
    ['-C', root, 'ls-files', '-z', '-co', '--exclude-standard'],
    {
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER,
      env: withoutGitRepoEnv(env),
    },
  );
  const files = parseGitPathList(stdout);
  if (files.length === 0) return;
  const dest = mkdtempSync(join(tmpdir(), 'miton-gitleaks-'));
  try {
    materialiseSecretScanRoot(root, files, dest);
    // Scan from inside the temporary tree so finding paths stay relative and
    // the allowlist matches. An absolute --source makes every path miss it.
    await runGitleaks(
      ['detect', '--source', '.', '--no-git', '--config', config, '--redact=100'],
      dest,
      env,
    );
  } finally {
    rmSync(dest, { recursive: true, force: true });
  }
}

/**
 * @param {string} root
 */
export function gateStatusAbsolutePath(root) {
  return join(root, '.miton', 'cache', 'gate-status.json');
}

/**
 * @typedef {{
 *   name: string;
 *   status: 'pending' | 'running' | 'passed' | 'failed' | 'skipped';
 *   durationMs?: number;
 *   reason?: string;
 * }} GateStatusStep
 */

/**
 * @typedef {{
 *   version: 1;
 *   status: 'running' | 'passed' | 'failed';
 *   mode: 'affected' | 'full' | 'default';
 *   base: string;
 *   startedAt: string;
 *   finishedAt?: string;
 *   totalMs?: number;
 *   branch?: string;
 *   headSha?: string;
 *   steps: GateStatusStep[];
 * }} GateStatusSnapshot
 */

/**
 * @param {{
 *   status: GateStatusSnapshot['status'];
 *   mode: GateStatusSnapshot['mode'];
 *   base: string;
 *   startedAt: string;
 *   finishedAt?: string;
 *   totalMs?: number;
 *   branch?: string;
 *   headSha?: string;
 *   steps: GateStatusStep[];
 * }} partial
 * @returns {GateStatusSnapshot}
 */
export function buildGateStatusSnapshot(partial) {
  /** @type {GateStatusSnapshot} */
  const snapshot = {
    version: 1,
    status: partial.status,
    mode: partial.mode,
    base: partial.base,
    startedAt: partial.startedAt,
    steps: partial.steps.map((s) => ({ ...s })),
  };
  if (partial.finishedAt !== undefined) snapshot.finishedAt = partial.finishedAt;
  if (partial.totalMs !== undefined) snapshot.totalMs = partial.totalMs;
  if (partial.branch !== undefined) snapshot.branch = partial.branch;
  if (partial.headSha !== undefined) snapshot.headSha = partial.headSha;
  return snapshot;
}

/**
 * Best-effort atomic write. Never throws to the caller — gate results must
 * not fail because the status file could not be written.
 *
 * @param {string} root
 * @param {GateStatusSnapshot} snapshot
 * @param {NodeJS.WritableStream} [stderr]
 * @returns {boolean} true when the write succeeded
 */
export function writeGateStatusFile(root, snapshot, stderr = process.stderr) {
  try {
    const dir = join(root, '.miton', 'cache');
    mkdirSync(dir, { recursive: true });
    const target = gateStatusAbsolutePath(root);
    const tmp = join(dir, `gate-status.${process.pid}.${Date.now()}.tmp`);
    writeFileSync(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
    renameSync(tmp, target);
    return true;
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    stderr.write(`gate-suite: could not write ${GATE_STATUS_RELATIVE_PATH}: ${message}\n`);
    return false;
  }
}

/**
 * @param {string} root
 * @returns {Promise<{ branch?: string; headSha?: string }>}
 */
async function resolveGitIdentity(root) {
  /** @type {{ branch?: string; headSha?: string }} */
  const identity = {};
  try {
    const { stdout: branch } = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER,
    });
    const trimmed = branch.trim();
    if (trimmed) identity.branch = trimmed;
  } catch {
    /* ignore */
  }
  try {
    const { stdout: sha } = await execFileAsync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER,
    });
    const trimmed = sha.trim();
    if (trimmed) identity.headSha = trimmed;
  } catch {
    /* ignore */
  }
  return identity;
}

/** Paths that require Signature UI visual sentinels + desktop e2e smoke. */
export const SIGNATURE_UI_PATH_PATTERNS = Object.freeze([
  /^apps\/desktop\/src\//,
  /^apps\/desktop\/index\.html$/,
  /^apps\/desktop\/vite\.config\./,
  /^apps\/desktop\/tailwind/,
  /^apps\/desktop\/postcss/,
  /^packages\/(?:ui|app-kit)\//,
  /^packages\/e2e\//,
  /^scripts\/capture-.*specimen/,
  /^scripts\/capture-signature/,
  /^scripts\/lint-signature-ui/,
  /^scripts\/lint-design-authority/,
  /^scripts\/lint-canonical-ui/,
  /^scripts\/lint-production-mounts/,
  /^docs\/reference\/ui-signature\//,
]);

/** Test and specimen inputs are evidence/tooling, not production UI paths. */
const SIGNATURE_UI_AUTHORITY_PATH_PATTERNS = Object.freeze([
  /^packages\/e2e\//,
  /^docs\/reference\/ui-signature\//,
]);

/**
 * @param {string} path
 */
function isTestOnlyUiPath(path) {
  return (
    /(?:^|\/)(?:__tests__|__fixtures__|__mocks__|__snapshots__|tests?|fixtures?|mocks?|stories|__stories__)(?:\/|$)/.test(
      path,
    ) ||
    /\.(?:test|spec|stories)\.[^/]+$/.test(path) ||
    /\.d\.[cm]?ts$/.test(path)
  );
}

/**
 * `apps/companion-web` is outside the pnpm workspace, so turbo never selects it
 * for build, test or dependency checks. Any app change must select its complete
 * root verifier in affected mode; default/full mode reaches it through root test.
 * `packages/companion` is the vendored protocol source: changing it must re-run
 * the parity gate so a stale tarball cannot slip past an affected push.
 */
export const COMPANION_WEB_PATH_PATTERNS = Object.freeze([
  /^apps\/companion-web\//,
  /^packages\/companion\//,
  /^\.github\/dependabot\.yml$/,
  /^scripts\/verify-companion-web-lock/,
  /^scripts\/verify-companion-web-parity/,
  /^scripts\/audit-companion-privacy/,
]);

/**
 * Affected Turbo tests do not run the root `pnpm test` post-step that owns the
 * Worker contract and credential-free dry-run matrix. Re-add it when a Worker,
 * one of its imported workspace packages, or its verifier changes.
 */
export const WORKER_PATH_PATTERNS = Object.freeze([
  /^workers\//,
  /^packages\/(?:aegis|companion|oauth|shared|themis|treasury|ui)\//,
  /^scripts\/(?:verify-worker-(?:contracts|dry-run)(?:\.test)?\.mjs|worker-contracts\.mjs|wrangler-config(?:\.test)?\.mjs)$/,
  /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/,
]);

export const RUST_PATH_PATTERNS = Object.freeze([
  /^apps\/desktop\/src-tauri\//,
  /^apps\/desktop\/src-tauri\/Cargo\.(toml|lock)$/,
  // Moving the toolchain pin changes clippy/cargo behaviour — it must run.
  /^rust-toolchain\.toml$/,
  // The Rust egress contract lint runs in this track, so editing it must run it.
  /^scripts\/lint-rust-egress/,
]);

export const DEPENDENCY_AUDIT_PATH_PATTERNS = Object.freeze([
  /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc)$/,
  /^apps\/desktop\/src-tauri\/Cargo\.(?:toml|lock)$/,
  /^patches\//,
  /^scripts\/(?:audit-deps|audit-cargo-deps|verify-dependency-patches|dependency-patches)/,
]);

export const DOC_PATH_PATTERNS = Object.freeze([
  /\.mdx?$/i,
  /^docs\//,
  /^scripts\/docs-policy\.json$/,
  /^scripts\/lint-doc-lifecycle/,
]);

export const CATALOGUE_PATH_PATTERNS = Object.freeze([
  /^packages\/providers\/(?:src|data)\//,
  /^apps\/cli\/(?:src|assets)\/(?:.*models-dev|.*catalogue|.*opencode)/,
  /^apps\/desktop\/src\/lib\/(?:catalogue|egress)\//,
  /^packages\/pathfinder\/data\//,
  /^scripts\/(?:verify-models-dev-catalogue|sync-models-dev-catalogue|generate-catalogue-artifacts|sync-opencode-dialect|verify-catalogue-api-routing|verify-opencode-dialect-coverage)/,
]);

export function isDependencyAuditRelevant(paths) {
  return paths.some((path) => pathMatchesAny(path, DEPENDENCY_AUDIT_PATH_PATTERNS));
}

export function isCatalogueRelevant(paths) {
  return paths.some((path) => pathMatchesAny(path, CATALOGUE_PATH_PATTERNS));
}

/**
 * Paths that can change the desktop cold-start payload the bundle-budget gate
 * measures (`PBR-023`): the desktop app and its build config, any workspace
 * package source that enters the desktop graph, and the dependency manifests.
 * Docs-, audit- and tooling-only pushes skip it — the same smart-skip
 * discipline as the visual gates. (This gate used to be orphaned: the register
 * item T3 wires it into the suite.)
 */
export const DESKTOP_BUNDLE_PATH_PATTERNS = Object.freeze([
  // The native shell changes the packaged binary, not the WebView cold-start
  // payload measured by this gate.
  /^apps\/desktop\/(?!src-tauri(?:\/|$))/,
  /^packages\/[^/]+\/src\//,
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^scripts\/verify-desktop-bundle-budgets/,
  /^scripts\/desktop-startup-budgets\.json$/,
]);

/**
 * Paths that rewire the gate or the turbo graph. Narrower than "any scripts/"
 * so a Dependabot contract test or Signature UI audit script does not force a
 * full-workspace typecheck/test under `--affected`.
 */
export const FORCE_FULL_TURBO_PATTERNS = Object.freeze([
  /^scripts\/gate-suite(\.test)?\.mjs$/,
  /^scripts\/audit-deps\.mjs$/,
  /^scripts\/check-rules\.sh$/,
  /^\.husky\//,
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /^turbo\.json$/,
]);

/**
 * @param {readonly string[]} paths
 */
export function requiresFullTurbo(paths) {
  return paths.some((p) => pathMatchesAny(p, FORCE_FULL_TURBO_PATTERNS));
}

/**
 * Prefer the persistent Playwright browser cache over Cursor's ephemeral
 * `cursor-sandbox-cache` redirect (which forces a re-download every agent shell).
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{ platform?: NodeJS.Platform; home?: string }} [opts]
 */
export function resolvePlaywrightBrowsersPath(env = process.env, opts = {}) {
  const platform = opts.platform ?? process.platform;
  const home = opts.home ?? env.HOME ?? env.USERPROFILE ?? homedir();
  const persistent =
    platform === 'darwin'
      ? join(home, 'Library', 'Caches', 'ms-playwright')
      : platform === 'win32'
        ? join(home, 'AppData', 'Local', 'ms-playwright')
        : join(home, '.cache', 'ms-playwright');

  const current = env.PLAYWRIGHT_BROWSERS_PATH?.trim();
  if (
    current &&
    current !== '0' &&
    !current.includes('cursor-sandbox-cache') &&
    !current.includes('/T/cursor-') &&
    !current.startsWith('/var/folders/')
  ) {
    return current;
  }
  return persistent;
}

/**
 * Playwright 1.61 maps darwin 25+ to `mac26[-arm64]`, but local browser
 * installs still ship under the `chrome-*-mac-arm64` labels that older host
 * platforms resolve. Prefer an explicit arm64 host that matches the installed
 * Chromium when the caller has not already overridden it.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{ platform?: NodeJS.Platform; arch?: string; darwinRelease?: string }} [opts]
 * @returns {string | undefined}
 */
export function resolvePlaywrightHostPlatformOverride(env = process.env, opts = {}) {
  const existing = env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE?.trim();
  if (existing) return existing;

  const platform = opts.platform ?? process.platform;
  const arch = opts.arch ?? process.arch;
  if (platform !== 'darwin' || arch !== 'arm64') return undefined;

  const release = opts.darwinRelease ?? osRelease();
  const major = Number(String(release).split('.')[0] ?? 0);
  // darwin 25+ needs a stable arm64 host that matches
  // `chrome-headless-shell-mac-arm64` on this machine.
  if (major >= 25) return 'mac15-arm64';
  return undefined;
}

/**
 * Detect whether Playwright browsers are physically installed (either at the
 * standard persistent cache path or via PLAYWRIGHT_BROWSERS_PATH). Returns
 * false in sandbox environments (Cursor, Claude) where Chromium was never
 * installed — the gate skips browser-dependent checks gracefully instead of
 * failing with a confusing "Executable doesn't exist" error.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{ platform?: NodeJS.Platform; home?: string }} [opts]
 */
export function browsersAvailable(env = process.env, opts = {}) {
  const browsersPath = resolvePlaywrightBrowsersPath(env, opts);
  if (!existsSync(browsersPath)) return false;
  try {
    const entries = readdirSync(browsersPath);
    return entries.some((entry) => entry.startsWith('chromium-'));
  } catch {
    return false;
  }
}

/**
 * Git exports repo-locating variables to hooks (`GIT_DIR` is absolute inside
 * a linked worktree). Gate children inherit them, so a test that runs
 * `git config` / `git commit` in its own temp repo acted on Miton's real
 * repository instead — which is how commits came to be authored as
 * `Test <test@example.com>`. Gates run from the checkout root, so they never
 * need these.
 */
export const GIT_REPO_ENV_KEYS = Object.freeze([
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_PREFIX',
  'GIT_NAMESPACE',
]);

/**
 * @param {NodeJS.ProcessEnv} env
 * @returns {NodeJS.ProcessEnv}
 */
export function withoutGitRepoEnv(env) {
  const next = { ...env };
  for (const key of GIT_REPO_ENV_KEYS) delete next[key];
  return next;
}

/**
 * Prefer the persistent Cargo target cache over Cursor's ephemeral
 * `cursor-sandbox-cache` redirect (which breaks native crate cmake builds).
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{ home?: string }} [opts]
 */
export function resolveCargoTargetDir(env = process.env, opts = {}) {
  const home = opts.home ?? env.HOME ?? env.USERPROFILE ?? homedir();
  const persistent = join(home, '.cache', 'miton-target');
  const current = env.CARGO_TARGET_DIR?.trim();
  if (current && !current.includes('cursor-sandbox-cache') && !current.includes('/T/cursor-')) {
    return current;
  }
  return persistent;
}

/**
 * Select the dedicated pre-push Playwright port, avoiding adoption of a
 * long-lived dev server from another run or worktree.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {Promise<number>}
 */
export async function resolvePrePushPort(env = process.env) {
  const configured = env.MITON_PRE_PUSH_PORT?.trim();
  if (configured) {
    const port = Number(configured);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      throw new Error('MITON_PRE_PUSH_PORT must be an integer from 1 to 65535');
    }
    return port;
  }

  const server = createServer();
  const port = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close();
        reject(new Error('Could not resolve a pre-push loopback port'));
        return;
      }
      server.close((error) => {
        if (error) reject(error);
        else resolve(address.port);
      });
    });
  });
  return port;
}

/**
 * @param {{
 *   rustOnly?: boolean;
 *   tsOnly?: boolean;
 *   unitOnly?: boolean;
 *   full?: boolean;
 *   forceSignatureUi?: boolean;
 *   prePush?: boolean;
 *   base?: string;
 * }} options
 */
export function validateGateMode(options) {
  if (options.rustOnly && options.tsOnly) {
    throw new Error('--rust-only and --ts-only are mutually exclusive');
  }
  if (options.unitOnly && (options.rustOnly || options.full || options.forceSignatureUi)) {
    throw new Error(
      '--unit-only is incompatible with --rust-only, --full and --force-signature-ui',
    );
  }
  if (options.prePush && options.unitOnly) {
    throw new Error(
      '--pre-push is incompatible with --unit-only because a push requires secret scanning',
    );
  }
  if (options.base !== undefined && options.base.trim().length === 0) {
    throw new Error('--base must not be empty');
  }
}

/**
 * @param {readonly string[]} argv
 * @param {NodeJS.ProcessEnv} [env]
 */
export function parseGateArgs(argv, env = process.env) {
  const getBase = () => {
    for (const arg of argv) {
      if (arg.startsWith('--base=')) return arg.slice('--base='.length);
    }
    if (env.MITON_GATE_BASE && env.MITON_GATE_BASE.trim()) return env.MITON_GATE_BASE.trim();
    return 'origin/main';
  };

  const full = argv.includes('--full') || env.MITON_GATE_FULL === '1';
  const affected = !full && (argv.includes('--affected') || env.MITON_GATE_AFFECTED === '1');
  const forceSignatureUi = full || argv.includes('--force-signature-ui');
  const noBrowser = argv.includes('--no-browser') || env.MITON_GATE_NO_BROWSER === '1';
  const unitOnly = argv.includes('--unit-only') || env.MITON_GATE_UNIT_ONLY === '1';
  const args = {
    dry: argv.includes('--dry'),
    rustOnly: argv.includes('--rust-only'),
    tsOnly: argv.includes('--ts-only'),
    unitOnly,
    affected,
    full,
    forceSignatureUi,
    noBrowser,
    continueOnFailure: argv.includes('--continue') || env.MITON_GATE_CONTINUE === '1',
    prePush: argv.includes('--pre-push'),
    base: getBase(),
  };
  validateGateMode(args);
  return args;
}

/**
 * @param {string} path
 * @param {readonly RegExp[]} patterns
 */
export function pathMatchesAny(path, patterns) {
  const normalised = path.replaceAll('\\', '/');
  return patterns.some((re) => re.test(normalised));
}

/**
 * @param {readonly string[]} paths
 */
export function isSignatureUiRelevant(paths) {
  return paths.some((path) => {
    const normalised = path.replaceAll('\\', '/');
    // E2E baselines/specs and the design authority are deliberately visual
    // evidence even though they live under test/docs directories.
    if (pathMatchesAny(normalised, SIGNATURE_UI_AUTHORITY_PATH_PATTERNS)) return true;
    if (isTestOnlyUiPath(normalised)) return false;
    return pathMatchesAny(normalised, SIGNATURE_UI_PATH_PATTERNS);
  });
}

/**
 * @param {readonly string[]} paths
 */
export function isWorkerRelevant(paths) {
  return paths.some((p) => pathMatchesAny(p, WORKER_PATH_PATTERNS));
}

/**
 * @param {readonly string[]} paths
 */
export function isRustRelevant(paths) {
  return paths.some((p) => pathMatchesAny(p, RUST_PATH_PATTERNS));
}

/**
 * @param {readonly string[]} paths
 */
export function isCompanionWebRelevant(paths) {
  return paths.some((p) => pathMatchesAny(p, COMPANION_WEB_PATH_PATTERNS));
}

/**
 * Documentation gates are cheap and must run on a docs-only push, which no
 * other track selects.
 * @param {readonly string[]} paths
 */
export function isDocsRelevant(paths) {
  return paths.some((p) => pathMatchesAny(p, DOC_PATH_PATTERNS));
}

/**
 * @param {readonly string[]} paths
 */
export function isDesktopBundleRelevant(paths) {
  return paths.some((p) => pathMatchesAny(p, DESKTOP_BUNDLE_PATH_PATTERNS));
}

/**
 * Turbo filter: changed packages since `base` plus all dependents.
 * @param {string} base
 */
export function turboAffectedFilter(base) {
  return `...[${base}]`;
}

/**
 * List paths changed between `base` and HEAD (three-dot), plus unstaged/staged
 * working-tree changes so an uncommitted local gate run still scopes correctly.
 * @param {string} root
 * @param {string} base
 * @returns {Promise<string[]>}
 */
export async function listChangedPaths(root, base) {
  const paths = new Set();
  const addPaths = (stdout) => {
    for (const path of parseGitPathList(stdout)) paths.add(path.replaceAll('\\', '/'));
  };
  const gitOptions = { cwd: root, encoding: 'utf8', maxBuffer: MAX_BUFFER };

  try {
    const { stdout: committed } = await execFileAsync(
      'git',
      ['diff', '--name-only', '-z', '--no-renames', `${base}...HEAD`],
      gitOptions,
    );
    addPaths(committed);
  } catch {
    // Base may be missing on a fresh clone — fall through to working tree.
  }

  try {
    const { stdout: unstaged } = await execFileAsync(
      'git',
      ['diff', '--name-only', '-z', '--no-renames', 'HEAD'],
      gitOptions,
    );
    addPaths(unstaged);
  } catch {
    /* ignore */
  }

  try {
    const { stdout: staged } = await execFileAsync(
      'git',
      ['diff', '--name-only', '-z', '--no-renames', '--cached'],
      gitOptions,
    );
    addPaths(staged);
  } catch {
    /* ignore */
  }

  return [...paths];
}

function fmtMs(ms) {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

/**
 * @param {string} tool
 */
async function toolAvailable(tool) {
  try {
    if (tool === 'cargo-audit') {
      await execFileAsync('cargo', ['audit', '--version'], {
        encoding: 'utf8',
        maxBuffer: MAX_BUFFER,
      });
      return true;
    }
    await execFileAsync(tool, ['--version'], { encoding: 'utf8', maxBuffer: MAX_BUFFER });
    return true;
  } catch {
    return false;
  }
}

/**
 * @typedef {{ name: string; durationMs: number; status: 'passed' | 'failed' | 'skipped' }} GateStep
 */

/**
 * Run platform-heavy tracks without overlapping real-time browser journeys and
 * Rust compilation. Windows keeps TypeScript first to avoid cold-MSVC/WebView
 * contention; other hosts run Rust first.
 *
 * @param {Array<() => Promise<void>>} tracks
 * @param {NodeJS.Platform} [platform]
 */
export async function runHeavyTracksSequentially(tracks, platform = process.platform) {
  const ordered = platform === 'win32' ? tracks.toReversed() : tracks;
  for (const track of ordered) await track();
}

/**
 * @param {{
 *   dry?: boolean;
 *   rustOnly?: boolean;
 *   tsOnly?: boolean;
 *   unitOnly?: boolean;
 *   affected?: boolean;
 *   full?: boolean;
 *   forceSignatureUi?: boolean;
 *   noBrowser?: boolean;
 *   continueOnFailure?: boolean;
 *   prePush?: boolean;
 *   pushTuples?: ReturnType<typeof parsePrePushTuples>;
 *   base?: string;
 *   root?: string;
 *   cargoDir?: string;
 *   stdout?: NodeJS.WritableStream;
 *   stderr?: NodeJS.WritableStream;
 * }} [options]
 * @returns {Promise<{ ok: boolean; steps: GateStep[]; totalMs: number; exitCode: number }>}
 */
export async function runGateSuite(options = {}) {
  const root = options.root ?? ROOT;
  const cargoDir = options.cargoDir ?? CARGO_DIR;
  const out = options.stdout ?? process.stdout;
  const err = options.stderr ?? process.stderr;

  const dry = options.dry ?? false;
  const rustOnly = options.rustOnly ?? false;
  const tsOnly = options.tsOnly ?? false;
  // `--unit-only` runs nothing but the TS unit-test gate: the trimmed CI job
  // owns lint/typecheck/script-tests as separate steps (toolchain T1) and this
  // flag borrows the suite's affected-test contract instead of duplicating its
  // turbo construction in workflow YAML.
  const unitOnly = options.unitOnly ?? false;
  const affected = options.affected ?? false;
  const full = options.full ?? false;
  const forceSignatureUi = options.forceSignatureUi ?? full;
  const noBrowser = options.noBrowser ?? false;
  const continueOnFailure = options.continueOnFailure ?? false;
  const pushTuples = options.pushTuples;
  const prePush = options.prePush === true || pushTuples !== undefined;
  let base = options.base ?? 'origin/main';
  const mode = full ? 'full' : affected ? 'affected' : 'default';

  /** @type {GateStep[]} */
  const steps = [];
  /** @type {GateStatusStep[]} */
  const statusSteps = [];
  const start = Date.now();
  const startedAt = new Date(start).toISOString();
  let gitIdentity = await resolveGitIdentity(root);

  const write = (stream, text) => {
    stream.write(text);
  };

  const flushStatus = (overall) => {
    writeGateStatusFile(
      root,
      buildGateStatusSnapshot({
        status: overall,
        mode,
        base,
        startedAt,
        branch: gitIdentity.branch,
        headSha: gitIdentity.headSha,
        steps: statusSteps,
        ...(overall !== 'running'
          ? { finishedAt: new Date().toISOString(), totalMs: Date.now() - start }
          : {}),
      }),
      err,
    );
  };

  try {
    validateGateMode({
      rustOnly,
      tsOnly,
      unitOnly,
      full,
      forceSignatureUi,
      prePush,
      base,
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    write(err, `gate-suite: ${message}\n`);
    flushStatus('failed');
    return { ok: false, steps, totalMs: Date.now() - start, exitCode: 2 };
  }

  const skip = (name, reason) => {
    steps.push({ name, durationMs: 0, status: 'skipped' });
    statusSteps.push({ name, status: 'skipped', durationMs: 0, reason });
    write(out, `  ${name} (skipped) ... ${reason}\n`);
    flushStatus('running');
    // Return true so `skip(...)` is safe inside `Promise.all` + `.every(Boolean)`
    // (a skipped gate must not poison the suite as a false failure).
    return true;
  };

  /**
   * @param {string} name
   * @param {() => Promise<void>} fn
   */
  const runGate = async (name, fn) => {
    if (dry) {
      write(out, `  [dry] ${name}\n`);
      steps.push({ name, durationMs: 0, status: 'skipped' });
      statusSteps.push({ name, status: 'skipped', durationMs: 0, reason: 'dry run' });
      flushStatus('running');
      return true;
    }
    const started = Date.now();
    statusSteps.push({ name, status: 'running' });
    flushStatus('running');
    write(out, `  ${name} ... `);
    try {
      await fn();
      const ms = Date.now() - started;
      write(out, `passed (${fmtMs(ms)})\n`);
      steps.push({ name, durationMs: ms, status: 'passed' });
      const idx = statusSteps.findLastIndex((s) => s.name === name && s.status === 'running');
      if (idx >= 0) {
        statusSteps[idx] = { name, status: 'passed', durationMs: ms };
      } else {
        statusSteps.push({ name, status: 'passed', durationMs: ms });
      }
      flushStatus('running');
      return true;
    } catch (cause) {
      const ms = Date.now() - started;
      write(out, `FAILED (${fmtMs(ms)})\n`);
      const message = cause instanceof Error ? cause.message : String(cause);
      write(err, `    ${message.slice(-8500).replaceAll('\n', '\n    ')}\n`);
      steps.push({ name, durationMs: ms, status: 'failed' });
      const idx = statusSteps.findLastIndex((s) => s.name === name && s.status === 'running');
      if (idx >= 0) {
        statusSteps[idx] = { name, status: 'failed', durationMs: ms };
      } else {
        statusSteps.push({ name, status: 'failed', durationMs: ms });
      }
      flushStatus('running');
      return false;
    }
  };

  /** @type {Awaited<ReturnType<typeof resolvePrePushScopes>> | undefined} */
  let pushScopes;
  if (prePush) {
    if (pushTuples !== undefined) {
      const requestedUpdates = selectPrePushUpdates(pushTuples);
      base =
        requestedUpdates.length === 0
          ? '(deletion only)'
          : requestedUpdates
              .map((tuple) =>
                isZeroObjectId(tuple.remoteSha) ? `${tuple.remoteRef} (new)` : tuple.remoteSha,
              )
              .join(', ');
    }
    try {
      if (pushTuples === undefined || pushTuples.length === 0) {
        throw new Error('No pre-push ref updates were provided on stdin');
      }
      pushScopes = await resolvePrePushScopes(root, pushTuples, { requireClean: !dry });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      write(err, `gate-suite: push attestation failed: ${message}\n`);
      flushStatus('failed');
      return { ok: false, steps, totalMs: Date.now() - start, exitCode: 2 };
    }
  }

  if (pushScopes !== undefined && pushScopes.length === 0) {
    base = '(deletion only)';
    write(out, '  pre-push: deletion-only ref update; no commits to gate\n');
    flushStatus('passed');
    write(out, `  Gate suite: PASSED (${fmtMs(Date.now() - start)})\n`);
    return { ok: true, steps, totalMs: Date.now() - start, exitCode: 0 };
  }

  if (pushScopes !== undefined) {
    const localSha = pushScopes[0]?.localSha ?? '';
    base = pushScopes
      .map((scope) =>
        isZeroObjectId(scope.remoteSha) ? `${scope.remoteRef} (new)` : scope.remoteSha,
      )
      .join(', ');
    gitIdentity = { ...gitIdentity, headSha: localSha };
    write(out, `  pre-push: exact local SHA ${localSha}\n`);
    for (const scope of pushScopes) {
      write(
        out,
        `  pre-push: ${scope.localRef} -> ${scope.remoteRef} (base=${isZeroObjectId(scope.remoteSha) ? 'empty tree' : scope.remoteSha})\n`,
      );
    }
    write(
      out,
      `  push attestation: ${dry ? 'clean tracked worktree required' : 'clean tracked worktree verified'}; ${PRE_PUSH_UNTRACKED_POLICY}\n`,
    );
  }

  let ok = true;
  let stopped = false;
  let failFastReason = '';
  const recordResult = (/** @type {boolean} */ result) => {
    ok = result && ok;
    if (!result && !continueOnFailure && !stopped) {
      stopped = true;
      failFastReason =
        'fail-fast after an earlier gate failed (use --continue for full diagnostics)';
      write(err, `  ${failFastReason}\n`);
    }
    return result;
  };

  /**
   * Run a dependent gate, or record why fail-fast omitted it. Skipped gates do
   * not turn a previously green run red; --continue disables this stop.
   *
   * @param {string} name
   * @param {() => Promise<void>} fn
   */
  const stageGate = async (name, fn) => {
    if (stopped) return skip(name, failFastReason);
    return recordResult(await runGate(name, fn));
  };

  const cargo = async (cmd, args, timeoutMs = GATE_TIMEOUT_MS) => {
    try {
      await execFileAsync('cargo', [cmd, ...args], {
        cwd: cargoDir,
        encoding: 'utf8',
        maxBuffer: MAX_BUFFER,
        timeout: timeoutMs,
        env: gateEnv,
      });
    } catch (cause) {
      throw new Error(gateFailureDetail(cause));
    }
  };

  // Escape Cursor's ephemeral sandbox browser cache so visual gates reuse the
  // persistent Playwright install instead of re-downloading Chromium.
  const playwrightBrowsersPath = resolvePlaywrightBrowsersPath(process.env);
  const playwrightHostPlatform = resolvePlaywrightHostPlatformOverride(process.env);
  const cargoTargetDir = resolveCargoTargetDir(process.env);
  const prePushPort = await resolvePrePushPort(process.env);
  const gateEnv = {
    ...withoutGitRepoEnv(process.env),
    VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true',
    CARGO_TARGET_DIR: cargoTargetDir,
    PLAYWRIGHT_BROWSERS_PATH: playwrightBrowsersPath,
    // Smoke and signature run sequentially in full mode, so the same isolated
    // loopback port can serve both without adopting another worktree's server.
    MITON_PRE_PUSH_PORT: String(prePushPort),
    MITON_SIGNATURE_PORT: String(prePushPort),
    ...(playwrightHostPlatform
      ? { PLAYWRIGHT_HOST_PLATFORM_OVERRIDE: playwrightHostPlatform }
      : {}),
  };
  if (process.env.PLAYWRIGHT_BROWSERS_PATH !== playwrightBrowsersPath) {
    write(out, `  playwright: using ${playwrightBrowsersPath}\n`);
  }
  if (playwrightHostPlatform && !process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE?.trim()) {
    write(out, `  playwright: host platform ${playwrightHostPlatform}\n`);
  }
  write(out, `  playwright: isolated pre-push port ${prePushPort}\n`);

  const shell = async (cmd, timeoutMs = GATE_TIMEOUT_MS, env = gateEnv) => {
    try {
      const running = execAsync(cmd, {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: MAX_BUFFER,
        timeout: timeoutMs,
        env,
      });
      // Hosted unit runs can stall before any failure is printed. Stream their
      // progress while retaining the bounded buffer for failure diagnostics.
      if (unitOnly) {
        running.child.stdout?.on('data', (chunk) => write(out, String(chunk)));
        running.child.stderr?.on('data', (chunk) => write(err, String(chunk)));
      }
      await running;
    } catch (cause) {
      throw new Error(gateFailureDetail(cause));
    }
  };

  if (!existsSync(resolve(root, 'pnpm-lock.yaml'))) {
    write(err, 'gate-suite: pnpm-lock.yaml not found — run pnpm install first\n');
    flushStatus('failed');
    return { ok: false, steps, totalMs: Date.now() - start, exitCode: 2 };
  }
  if (!existsSync(resolve(cargoDir, 'Cargo.lock'))) {
    write(err, 'gate-suite: Cargo.lock not found — run cargo build first\n');
    flushStatus('failed');
    return { ok: false, steps, totalMs: Date.now() - start, exitCode: 2 };
  }
  if (!dry && !unitOnly && !(await toolAvailable('gitleaks'))) {
    write(
      err,
      'gate-suite: gitleaks is required for a real gate run — install it before pushing (missing secret scanning fails closed)\n',
    );
    flushStatus('failed');
    return { ok: false, steps, totalMs: Date.now() - start, exitCode: 2 };
  }

  let startFingerprint;
  if (!dry) {
    try {
      startFingerprint = await captureWorktreeFingerprint(root);
      gitIdentity = await resolveGitIdentity(root);
    } catch (cause) {
      write(
        err,
        `gate-suite: cannot fingerprint the worktree: ${cause instanceof Error ? cause.message : String(cause)}\n`,
      );
      flushStatus('failed');
      return { ok: false, steps, totalMs: Date.now() - start, exitCode: 2 };
    }
  }

  // Stale branch check (non-blocking).
  try {
    const { stdout: oldestCommitStr } = await execAsync(
      'git log --reverse --format=%ct $(git merge-base HEAD main 2>/dev/null || echo HEAD)..HEAD 2>/dev/null | head -1 || echo 0',
      { cwd: root, encoding: 'utf8' },
    );
    const oldestCommit = Number(oldestCommitStr.trim());
    if (oldestCommit > 0) {
      const ageDays = Math.floor((Date.now() / 1000 - oldestCommit) / 86400);
      if (ageDays > 7) {
        write(
          err,
          `\n  \x1b[0;33m⚠\x1b[0m  Branch is ${ageDays} days old. Consider merging or rebasing.\n\n`,
        );
      }
    }
  } catch {
    /* non-blocking */
  }

  // Push mode already resolved exact remote-to-local diffs. Direct runs retain
  // the existing base...HEAD plus working-tree contract.
  const changedPaths =
    pushScopes !== undefined
      ? [...new Set(pushScopes.flatMap((scope) => scope.changedPaths))]
      : await listChangedPaths(root, base);
  // Rust skip only applies under --affected; an explicit --rust-only always
  // selects Rust even when the current diff has no Rust paths.
  const runRust =
    rustOnly ||
    (!tsOnly &&
      !unitOnly &&
      (!affected || changedPaths.length === 0 || isRustRelevant(changedPaths)));
  const runTs = !rustOnly;
  // Smart-skip desktop behavioural smoke when the push touches no UI-relevant
  // paths. Explicit full/signature mode also selects the visual sentinels; the
  // ordinary affected lane leaves pixels to mandatory Linux post-push.
  // Empty path set (unresolvable base / identical to base) keeps the suites —
  // safer than silently dropping UI coverage.
  const shouldRunUiGates = (() => {
    if (!runTs) return false;
    if (forceSignatureUi) return true;
    if (changedPaths.length === 0) return true;
    return isSignatureUiRelevant(changedPaths);
  })();
  // Root gate wiring / workspace manifests sit outside turbo packages. A new
  // ref or multiple remote bases has no single honest Turbo base, so those
  // pushes conservatively use full workspace tests while retaining path-based
  // Rust/UI/bundle selection.
  const turboBase =
    pushScopes === undefined
      ? base
      : pushScopes.length === 1
        ? !isZeroObjectId(pushScopes[0]?.remoteSha ?? '')
          ? (pushScopes[0]?.remoteSha ?? null)
          : (pushScopes[0]?.resolvedBase ?? null)
        : null;
  const useAffectedTurbo =
    affected && changedPaths.length > 0 && !requiresFullTurbo(changedPaths) && turboBase !== null;
  // Default/full root test runs the complete Worker verifiers. Affected
  // Turbo calls Turbo directly, so restore those excluded root graphs when one
  // of their paths changed.
  const runWorkerVerification = runTs && useAffectedTurbo && isWorkerRelevant(changedPaths);

  const turboFilter = useAffectedTurbo
    ? `--filter="${turboAffectedFilter(turboBase ?? base)}"`
    : '';
  const typecheckCmd = useAffectedTurbo
    ? `pnpm --reporter=append-only exec turbo typecheck ${turboFilter}`
    : 'pnpm --reporter=append-only typecheck';
  // Turbo's filter selects affected *packages*; within `@miton/desktop` that
  // still means all 1,523 test files. `MITON_VITEST_BASE` adds the second level:
  // vitest walks its own module graph from the diff and runs only the impacted
  // files. Measured: a leaf component change goes 171s → 9.5s, a leaf lib
  // change → 8.1s. The var is in `turbo.json`'s `test.env`, so a changed-only
  // run can never collide with a full-suite cache entry.
  //
  // Affected mode only. `--full` (and CI) keep the whole suite, because the
  // module graph cannot see dynamic or string-keyed imports — fast selection is
  // for the push loop, not the authority.
  const testEnv = {
    ...gateEnv,
    ...(useAffectedTurbo ? { MITON_VITEST_BASE: turboBase ?? base } : {}),
    ...(process.platform === 'win32' ? { TURBO_CONCURRENCY: '1' } : {}),
  };
  const testCmd = useAffectedTurbo
    ? `pnpm --reporter=append-only exec turbo test ${turboFilter}`
    : unitOnly
      ? 'pnpm --reporter=append-only test:workspace'
      : 'pnpm --reporter=append-only test';
  const unitTestGateName = useAffectedTurbo
    ? `pnpm test (turbo affected, changed since ${base})`
    : unitOnly
      ? 'pnpm test:workspace (full TS unit suite)'
      : 'pnpm test (workspace + workers)';

  if (affected) {
    const fullTurboReason =
      pushScopes !== undefined && turboBase === null
        ? 'new or multiple remote bases'
        : changedPaths.length === 0
          ? 'empty diff'
          : 'gate/workspace wiring';
    write(
      out,
      useAffectedTurbo
        ? `  mode: affected (base=${base})\n`
        : `  mode: affected requested — full turbo (${fullTurboReason}; base=${base})\n`,
    );
  }
  if (!shouldRunUiGates) {
    write(out, `  signature-ui + e2e smoke: smart-skip (no UI-relevant paths since ${base})\n`);
  }
  if (affected && !runRust) {
    write(out, `  rust: smart-skip (no Rust paths since ${base})\n`);
  }

  flushStatus('running');

  // Phase 1: every cheap gate at once. A failure here stops the default run
  // before typecheck, tests, browser work or a cold Rust build. --continue
  // keeps the previous all-diagnostics behaviour.
  /** @type {Array<() => Promise<boolean>>} */
  const cheapGates = [];
  if (runRust) {
    // A forgotten egress accounting call should not cost a full Clippy run.
    cheapGates.push(() =>
      runGate('pnpm lint:rust-egress', () => shell('pnpm --reporter=append-only lint:rust-egress')),
    );
  } else if (!tsOnly) {
    skip('pnpm lint:rust-egress', `no Rust paths since ${base}`);
    skip('cargo clippy -- -D warnings', `no Rust paths since ${base}`);
    skip('cargo test', `no Rust paths since ${base}`);
  }
  const runDependencyAudit = !useAffectedTurbo || isDependencyAuditRelevant(changedPaths);
  const runLiveCatalogue = !useAffectedTurbo || isCatalogueRelevant(changedPaths);
  if (runTs && !unitOnly) {
    cheapGates.push(
      () => runGate('pnpm lint (biome)', () => shell('pnpm --reporter=append-only lint')),
      () =>
        runGate('pnpm lint:signature-ui', () =>
          shell('pnpm --reporter=append-only lint:signature-ui'),
        ),
      () =>
        runDependencyAudit
          ? runGate('pnpm audit:deps:all (pnpm + Cargo)', () =>
              // Contends with the other cheap audits; 5m is too tight on a loaded laptop.
              shell('pnpm --reporter=append-only audit:deps:all', 10 * 60 * 1000),
            )
          : skip(
              'pnpm audit:deps:all (pnpm + Cargo)',
              'no dependency inputs changed; nightly and full gates own advisory freshness',
            ),
      () =>
        runDependencyAudit
          ? runGate('pnpm audit:maintenance-freshness', () =>
              shell('pnpm --reporter=append-only audit:maintenance-freshness'),
            )
          : skip(
              'pnpm audit:maintenance-freshness',
              'no dependency inputs changed; nightly and full gates own maintenance freshness',
            ),
      () =>
        runGate('pnpm lint:monorepo-gates', () =>
          shell('pnpm --reporter=append-only lint:monorepo-gates'),
        ),
      () =>
        runGate('pnpm lint:settings-consumers', () =>
          shell('pnpm --reporter=append-only lint:settings-consumers'),
        ),
      () =>
        runGate('pnpm classify:findings', () =>
          shell('pnpm --reporter=append-only classify:findings'),
        ),
      () =>
        runGate('pnpm audit:threat-model', () =>
          shell('pnpm --reporter=append-only audit:threat-model'),
        ),
      () =>
        runGate('pnpm audit:orphans --strict', () =>
          shell('pnpm --reporter=append-only audit:orphans --strict'),
        ),
      () =>
        runGate('pnpm lint:catalogue-api-contract', () =>
          shell('pnpm --reporter=append-only lint:catalogue-api-contract'),
        ),
      () =>
        runLiveCatalogue
          ? runGate('pnpm lint:catalogue-apis (live)', () =>
              shell('pnpm --reporter=append-only lint:catalogue-apis'),
            )
          : skip(
              'pnpm lint:catalogue-apis (live)',
              'no catalogue inputs changed; nightly and Stage B own live freshness',
            ),
      // ADR-0241 — these wiring guards catch duplicate command registration,
      // unregistered renderer calls, dark menu items and one-sided events.
      () =>
        runGate('pnpm audit:tauri-surface', () =>
          shell('pnpm --reporter=append-only audit:tauri-surface'),
        ),
      () =>
        changedPaths.length === 0 || isDocsRelevant(changedPaths)
          ? runGate('pnpm lint:docs (lifecycle, links, format)', () =>
              shell(
                'pnpm --reporter=append-only lint:docs-links && pnpm --reporter=append-only lint:doc-lifecycle && pnpm --reporter=append-only format:docs:check && pnpm --reporter=append-only spell:docs',
              ),
            )
          : skip('pnpm lint:docs (lifecycle, links, format)', 'no documentation inputs changed'),
      () => runGate('pnpm lint:wiring', () => shell('pnpm --reporter=append-only lint:wiring')),
      () =>
        runGate('pnpm eval:run (eval harness)', () =>
          shell('pnpm --reporter=append-only eval:run'),
        ),
    );
  }
  const cheapResults = await Promise.all(cheapGates.map((gate) => gate()));
  for (const result of cheapResults) recordResult(result);

  // Secret scanning is cheap and security-critical, so it runs even when an
  // earlier lint/audit gate has already stopped the expensive tracks.
  if (!unitOnly) {
    recordResult(
      await runGate('gitleaks detect', () =>
        scanPushSecretRanges(
          root,
          pushScopes?.map((scope) => ({
            base: scope.remoteSha,
            head: scope.localSha,
            resolvedBase: scope.resolvedBase,
          })) ?? [{ base, head: 'HEAD' }],
          gateEnv,
        ),
      ),
    );
  }

  // Phase 2: typecheck gates the heavy suites. Unit tests then gate every
  // browser, bundle, Worker and Rust heavy gate.
  if (runTs) {
    if (!unitOnly) {
      await stageGate('pnpm typecheck (turbo)', () => shell(typecheckCmd));
    }
    await stageGate(unitTestGateName, () => shell(testCmd, WORKSPACE_TEST_TIMEOUT_MS, testEnv));
  }

  const runRustHeavyGates = async () => {
    if (!runRust) return;
    await stageGate('cargo clippy -- -D warnings', () =>
      cargo(
        'clippy',
        ['--locked', '--all-targets', '--', '-D', 'warnings'],
        CARGO_CLIPPY_TIMEOUT_MS,
      ),
    );
    await stageGate('cargo test', () =>
      cargo('test', ['--locked', '--', '--test-threads=4'], WORKSPACE_TEST_TIMEOUT_MS),
    );
    if (stopped) {
      skip('cargo audit', failFastReason);
      return;
    }
    // `pnpm audit:deps:all` already runs `cargo audit`. Two concurrent fetches
    // of ~/.cargo/advisory-db race on the git lock and fail the gate. Keep a
    // dedicated Rust-track scan only when the TS track is off.
    if (await toolAvailable('cargo-audit')) {
      if (runTs) {
        skip(
          'cargo audit',
          runDependencyAudit
            ? 'already covered by pnpm audit:deps:all (avoids advisory-db lock race)'
            : 'no Cargo dependency inputs changed; nightly and full gates own advisory freshness',
        );
      } else {
        await stageGate('cargo audit', () => cargo('audit', []));
      }
    } else {
      skip('cargo audit', 'run `cargo install cargo-audit --locked`');
    }
  };

  const runTypeScriptHeavyGates = async () => {
    if (!runTs || unitOnly) return;
    // Heavy suites stay one at a time: Vitest saturates its workers, while
    // Playwright adds Chromium and a Vite server. Racing them inflates wall
    // time and makes failures harder to read.
    /** @type {Array<() => Promise<boolean>>} */
    const heavyGates = [];
    if (runWorkerVerification) {
      heavyGates.push(() =>
        stageGate('pnpm verify:workers', () =>
          shell('pnpm --reporter=append-only verify:workers', 10 * 60 * 1000),
        ),
      );
    }
    if (shouldRunUiGates) {
      const haveBrowsers = !noBrowser && browsersAvailable(process.env);
      if (haveBrowsers) {
        heavyGates.push(() =>
          stageGate('pnpm test:pre-push (desktop smoke)', () =>
            shell('pnpm --filter @miton/e2e test:pre-push', UI_GATE_TIMEOUT_MS),
          ),
        );
        // Ordinary affected pushes stay fast and never author platform
        // snapshots. Explicit full/signature mode retains the visual contract;
        // the mandatory Linux post-push lane runs it after main advances.
        if (forceSignatureUi) {
          heavyGates.push(() =>
            stageGate('pnpm test:signature-ui (visual sentinels)', () =>
              shell('pnpm --filter @miton/e2e test:signature-ui', UI_GATE_TIMEOUT_MS),
            ),
          );
        }
      } else {
        skip(
          'pnpm test:pre-push (desktop smoke)',
          noBrowser ? '--no-browser (sandbox env)' : 'Playwright browsers unavailable',
        );
        if (!forceSignatureUi || noBrowser) {
          if (forceSignatureUi) {
            skip('pnpm test:signature-ui (visual sentinels)', '--no-browser (sandbox env)');
          }
        } else {
          // Full/signature mode has two visual paths: Playwright drives the
          // frozen baselines, or native browser tools capture the same cells
          // and attest to them. The attestation is re-derived and freshness-
          // checked, never taken on trust. This does not substitute for the
          // skipped behavioural smoke or the mandatory Linux post-push run.
          const { cells: requiredCells, reason: cellScope } = requiredVisualCells(changedPaths);
          const verdict = evaluateVisualAttestation({
            attestation: readVisualAttestation(root),
            requiredCells,
            uiFingerprint: computeUiFingerprint(root, changedPaths),
            root,
            ...(gitIdentity.headSha !== undefined ? { headSha: gitIdentity.headSha } : {}),
          });

          if (verdict.ok) {
            heavyGates.push(() =>
              stageGate(`visual attestation (internal, ${cellScope})`, async () => {
                write(out, `\n    ${verdict.reason}\n  `);
              }),
            );
          } else {
            heavyGates.push(() =>
              stageGate('pnpm test:signature-ui (visual sentinels)', () => {
                throw new Error(
                  `No visual evidence for this diff: ${verdict.reason}. ` +
                    'Either install Playwright (`pnpm exec playwright install chromium`), ' +
                    'or capture the cells with your native browser tool ' +
                    '(`node scripts/capture-specimens.mjs`) and record them ' +
                    '(`node scripts/visual-attest.mjs --from-screenshots`).',
                );
              }),
            );
          }
        }
      }
    } else {
      skip('pnpm test:pre-push (desktop smoke)', `no UI-relevant paths since ${base}`);
    }
    // Bundle budgets (PBR-023) measure the desktop cold-start payload.
    if (isDesktopBundleRelevant(changedPaths)) {
      heavyGates.push(() =>
        stageGate('pnpm verify:desktop-bundle-budgets', () =>
          shell('pnpm --reporter=append-only verify:desktop-bundle-budgets', UI_GATE_TIMEOUT_MS),
        ),
      );
    } else {
      skip('pnpm verify:desktop-bundle-budgets', `no desktop-graph paths since ${base}`);
    }
    for (const gate of heavyGates) await gate();
  };

  // Heavy tracks are sequential on every platform. Real-time browser journeys
  // raced cold Rust compilation and produced non-deterministic 5s assertion
  // failures under load; keeping each track bounded and isolated is cheaper
  // than retries or weakening the journey assertions. Windows retains its
  // TypeScript-first order because a cold MSVC build competes with WebView.
  /** @type {Array<() => Promise<void>>} */
  const heavyTracks = [];
  if (runRust) heavyTracks.push(runRustHeavyGates);
  if (runTs && !unitOnly) heavyTracks.push(runTypeScriptHeavyGates);
  await runHeavyTracksSequentially(heavyTracks, process.platform);

  if (!unitOnly && runTs) {
    // Every `scripts/*.test.mjs` — the scripts' own contract tests. Running
    // this CPU-heavy suite beside the other fast gates stretched it from 29s
    // alone to 148s under pre-push contention, beyond the measured 90s budget.
    // Keep it after all platform tracks so its duration check measures the
    // suite itself instead of unrelated test and browser load.
    await stageGate('pnpm test:scripts (scripts/*.test.mjs)', () =>
      shell('pnpm --reporter=append-only test:scripts', 10 * 60 * 1000),
    );
  }

  // Shared gates (always when not dry-skipping the whole suite).
  if (
    !dry &&
    !unitOnly &&
    root === ROOT &&
    matchesReferenceHost({
      platform: process.platform,
      arch: process.arch,
      logicalCpus: cpus().length,
      ci: Boolean(process.env.CI),
    })
  ) {
    await stageGate('suite duration budgets', async () => {
      const failures = evaluateSuiteDurations(steps);
      if (failures.length > 0) throw new Error(failures.join('\n'));
    });
  }

  if (startFingerprint !== undefined) {
    recordResult(
      await runGate('worktree quiescence', () => assertWorktreeQuiescent(root, startFingerprint)),
    );
  }

  const totalMs = Date.now() - start;
  flushStatus(ok ? 'passed' : 'failed');
  write(out, '\n');
  write(out, `  Gate suite: ${ok ? 'PASSED' : 'FAILED'} (${fmtMs(totalMs)})\n`);
  for (const step of steps) {
    if (step.status === 'skipped') continue;
    const mark = step.status === 'passed' ? '  \u2713' : '  \u2717';
    write(out, `${mark} ${step.name} (${fmtMs(step.durationMs)})\n`);
  }
  write(out, '\n');

  return { ok, steps, totalMs, exitCode: ok ? 0 : 1 };
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(resolve(entry)).href;
  } catch {
    return false;
  }
}

async function main() {
  const args = parseGateArgs(process.argv.slice(2));
  const pushTuples = args.prePush ? parsePrePushTuples(readFileSync(0, 'utf8')) : undefined;
  const result = await runGateSuite({ ...args, pushTuples });
  process.exitCode = result.exitCode;
}

if (isDirectRun()) {
  main().catch((cause) => {
    const message = cause instanceof Error ? cause.message : String(cause);
    process.stderr.write(`gate-suite: ${message}\n`);
    process.exitCode = 2;
  });
}
