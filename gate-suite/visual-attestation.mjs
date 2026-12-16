/**
 * Visual attestation — the record that the *internal* visual path ran.
 *
 * The gate needs visual verification to have happened by one of two means:
 * Playwright drives the baselines itself, or an agent with native browser
 * tools (Claude, Cursor, Codex — local or cloud) captures the same cells and
 * attests to it here. Agents without native tools (OpenChamber, OpenCode) have
 * only the Playwright path and must install Chromium.
 *
 * An attestation is *not* an opt-out. It is only accepted when it is:
 *   1. schema-valid,
 *   2. for the current `HEAD`, and
 *   3. fingerprinted against the exact UI file contents in the tree when it
 *      was written — so touching a component after capturing invalidates it.
 *
 * Without (3) an attestation would rot into the same silent pass as an
 * unconditional skip: written once, trusted forever, proving nothing about the
 * code actually being pushed.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const VISUAL_ATTESTATION_RELATIVE_PATH = '.miton/cache/visual-attestation.json';
export const VISUAL_CAPTURE_PLAN_RELATIVE_PATH = '.miton/cache/visual-capture-plan.json';

/** Screenshots the native path writes; gitignored (local evidence, not baselines). */
export const NATIVE_SCREENSHOT_DIR = 'apps/desktop/.polish-screenshots';

export const ATTESTATION_VERSION = 1;

/** @param {string} root */
export function visualAttestationAbsolutePath(root) {
  return join(root, VISUAL_ATTESTATION_RELATIVE_PATH);
}

/** @param {string} root */
export function visualCapturePlanAbsolutePath(root) {
  return join(root, VISUAL_CAPTURE_PLAN_RELATIVE_PATH);
}

/**
 * Fingerprint the UI-relevant files a diff touches, by content.
 *
 * Content-hashed rather than mtime-stamped so that checking out, reformatting,
 * or re-saving a file without changing it does not invalidate a good
 * attestation — while any real pixel-affecting edit does. A path that is
 * absent (deleted) hashes as `absent`, which is itself a change.
 *
 * @param {string} root
 * @param {readonly string[]} paths
 */
export function computeUiFingerprint(root, paths) {
  const relevant = [...paths].filter((p) => p.startsWith('apps/desktop/')).sort();
  const hash = createHash('sha256');
  for (const path of relevant) {
    hash.update(path);
    hash.update('\0');
    try {
      hash.update(
        createHash('sha256')
          .update(readFileSync(join(root, path)))
          .digest('hex'),
      );
    } catch {
      hash.update('absent');
    }
    hash.update('\n');
  }
  return `sha256:${hash.digest('hex')}`;
}

/**
 * Read the attestation, or `null` when absent/unreadable/not an object.
 *
 * @param {string} root
 * @returns {Record<string, unknown> | null}
 */
export function readVisualAttestation(root) {
  try {
    const raw = readFileSync(visualAttestationAbsolutePath(root), 'utf8');
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Best-effort atomic write. Mirrors `writeGateStatusFile`.
 *
 * @param {string} root
 * @param {Record<string, unknown>} payload
 */
export function writeVisualAttestation(root, payload) {
  const dir = join(root, '.miton', 'cache');
  mkdirSync(dir, { recursive: true });
  const target = visualAttestationAbsolutePath(root);
  const tmp = join(dir, `visual-attestation.${process.pid}.${Date.now()}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  renameSync(tmp, target);
  return target;
}

/**
 * Decide whether an attestation satisfies the visual gate.
 *
 * Evidence is part of the contract (toolchain register T12): a cell attested
 * `screenshot` must still have its capture on disk, byte-identical to what was
 * recorded — the gate re-derives the file, so a deleted or swapped PNG invalidates
 * the cell. A cell attested `declared` has no file evidence (a cloud agent's own
 * artefact store); it still counts, but the verdict names it as the weaker
 * record it is, so the downgrade is visible at gate time instead of being
 * indistinguishable from a verified capture. Any other evidence value is not
 * evidence and does not count.
 *
 * @param {object} input
 * @param {Record<string, unknown> | null} input.attestation
 * @param {readonly string[]} input.requiredCells
 * @param {string} input.uiFingerprint
 * @param {string} [input.headSha]
 * @param {string} [input.root] repository root — enables screenshot re-verification
 * @returns {{ ok: boolean; reason: string; missingCells: string[]; attestedCells: string[]; declaredCells: string[]; brokenEvidence: string[] }}
 */
export function evaluateVisualAttestation({
  attestation,
  requiredCells,
  uiFingerprint,
  headSha,
  root,
}) {
  const empty = {
    missingCells: [...requiredCells],
    attestedCells: [],
    declaredCells: [],
    brokenEvidence: [],
  };

  if (attestation === null) {
    return { ok: false, reason: 'no attestation recorded', ...empty };
  }
  if (attestation.version !== ATTESTATION_VERSION) {
    return {
      ok: false,
      reason: `attestation version ${String(attestation.version)} is not v${ATTESTATION_VERSION}`,
      ...empty,
    };
  }

  const cells = Array.isArray(attestation.cells) ? attestation.cells : null;
  if (cells === null) {
    return { ok: false, reason: 'attestation has no cells array', ...empty };
  }

  // Identity checks come before coverage: a stale attestation that happens to
  // list every cell is worse than one that lists none, because it looks fine.
  if (typeof headSha === 'string' && headSha.length > 0 && attestation.headSha !== headSha) {
    return {
      ok: false,
      reason: `attestation is for ${shortSha(attestation.headSha)}, HEAD is ${shortSha(headSha)}`,
      ...empty,
    };
  }
  if (attestation.uiFingerprint !== uiFingerprint) {
    return {
      ok: false,
      reason: 'UI files changed since the captures were attested',
      ...empty,
    };
  }

  /** @type {string[]} */
  const attestedCells = [];
  /** @type {string[]} */
  const declaredCells = [];
  /** @type {string[]} */
  const brokenEvidence = [];
  for (const cell of cells) {
    const name =
      typeof cell === 'object' &&
      cell !== null &&
      typeof (/** @type {any} */ (cell).name) === 'string'
        ? /** @type {any} */ (cell).name
        : null;
    if (name === null) continue;
    const evidence = /** @type {any} */ (cell).evidence;
    if (evidence === 'declared') {
      attestedCells.push(name);
      declaredCells.push(name);
      continue;
    }
    if (evidence === 'screenshot') {
      const relative = /** @type {any} */ (cell).screenshot;
      if (typeof root === 'string') {
        // The capture must still exist and still be the file that was attested.
        const described =
          typeof relative === 'string' ? describeScreenshot(join(root, relative)) : null;
        if (
          described === null ||
          described.bytes !== /** @type {any} */ (cell).bytes ||
          described.sha256 !== /** @type {any} */ (cell).sha256
        ) {
          brokenEvidence.push(name);
          continue;
        }
      }
      attestedCells.push(name);
      continue;
    }
    // Absent or unknown evidence is not evidence.
    brokenEvidence.push(name);
  }

  const attested = new Set(attestedCells);
  const missingCells = requiredCells.filter((name) => !attested.has(name));
  const evidenceNote =
    declaredCells.length > 0
      ? ` — ${String(declaredCells.length)} declared without file evidence`
      : '';
  if (brokenEvidence.length > 0) {
    return {
      ok: false,
      reason: `${String(brokenEvidence.length)} cell(s) have no usable evidence (missing, altered or unknown): ${brokenEvidence.join(', ')}`,
      missingCells,
      attestedCells,
      declaredCells,
      brokenEvidence,
    };
  }
  if (missingCells.length > 0) {
    return {
      ok: false,
      reason: `${missingCells.length} of ${requiredCells.length} required cells not attested`,
      missingCells,
      attestedCells,
      declaredCells,
      brokenEvidence,
    };
  }

  const tool = typeof attestation.tool === 'string' ? attestation.tool : 'unknown tool';
  return {
    ok: true,
    reason: `${requiredCells.length} cell(s) attested via ${tool}${evidenceNote}`,
    missingCells: [],
    attestedCells,
    declaredCells,
    brokenEvidence,
  };
}

/** @param {unknown} sha */
function shortSha(sha) {
  return typeof sha === 'string' && sha.length >= 8 ? sha.slice(0, 8) : String(sha ?? 'unknown');
}

/**
 * Name the agent's native browser tool from the environment, for the record
 * only — it never grants a pass on its own. An unrecognised host is reported
 * honestly rather than guessed at.
 *
 * @param {NodeJS.ProcessEnv} [env]
 */
export function detectNativeVisualTool(env = process.env) {
  if (env.CLAUDECODE === '1' || env.CLAUDE_CODE === '1') return 'claude-code';
  if (env.CURSOR_TRACE_ID || env.CURSOR_SESSION_ID) return 'cursor';
  if (env.CODEX_SANDBOX || env.CODEX_SESSION_ID) return 'codex';
  return null;
}

/** @param {string} root */
export function readVisualCapturePlan(root) {
  try {
    const parsed = JSON.parse(readFileSync(visualCapturePlanAbsolutePath(root), 'utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * @param {string} root
 * @param {Record<string, unknown>} payload
 */
export function writeVisualCapturePlan(root, payload) {
  const dir = join(root, '.miton', 'cache');
  mkdirSync(dir, { recursive: true });
  const target = visualCapturePlanAbsolutePath(root);
  writeFileSync(target, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return target;
}

/**
 * Hash + size a captured screenshot so the attestation records that a real
 * file existed, not merely that someone typed a cell name.
 *
 * @param {string} absolutePath
 * @returns {{ bytes: number; sha256: string } | null}
 */
export function describeScreenshot(absolutePath) {
  if (!existsSync(absolutePath)) return null;
  try {
    const buffer = readFileSync(absolutePath);
    if (buffer.length === 0) return null;
    return {
      bytes: buffer.length,
      sha256: `sha256:${createHash('sha256').update(buffer).digest('hex')}`,
    };
  } catch {
    return null;
  }
}
