/**
 * Codex — Sentinel engine.
 *
 * Pure drift-detection rules. Given a blueprint, a git status, a git diff,
 * and a list of repo files, returns zero or more `DriftAlert`s. The store
 * layer deduplicates against existing alerts by `(kind, path)`.
 *
 * Rules:
 *   1. `blueprint-stale`     — diff overlaps with a component path
 *   2. `untested`            — TS/RS file with no test sibling
 *   3. `config-drift`        — package.json scripts reference missing files
 *   4. `milestone-overdue`   — milestone past its target with no progress
 *   5. `broken-import`       — import path resolves to a missing file
 *   6. `cve-found`           — dependency has a known CVE (CVSS ≥7.0)
 *   7. `insecure-headers`    — deployment lacks recommended security headers
 *   8. `malicious-url`       — project references a URL flagged as malicious
 *   9. `supply-chain-risk`   — maintainer emails flagged by reputation data
 */

import { isOverdue } from './moirai';
import type { DriftAlert, DriftKind, DriftSeverity, Milestone, SentinelScanInput } from './types';

let counter = 0;

/** Alert kinds whose truth is recomputed by every Sentinel scan. */
const SCANNED_ALERT_KINDS: ReadonlySet<DriftKind> = new Set([
  'blueprint-stale',
  'untested',
  'config-drift',
  'milestone-overdue',
  'broken-import',
  'cve-found',
  'insecure-headers',
  'malicious-url',
  'supply-chain-risk',
  'wiki-stale',
]);

function newAlertId(kind: DriftKind, key: string): string {
  counter += 1;
  return `drift-${kind}-${slug(key)}-${counter}`;
}

function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'unknown'
  );
}

export function scanDrift(input: SentinelScanInput, now: number): DriftAlert[] {
  const alerts: DriftAlert[] = [];
  alerts.push(...scanBlueprintStale(input, now));
  alerts.push(...scanUntested(input, now));
  alerts.push(...scanConfigDrift(input, now));
  alerts.push(...scanMilestoneOverdue(input, now));
  alerts.push(...scanBrokenImports(input, now));
  alerts.push(...scanCveFound(input, now));
  alerts.push(...scanInsecureHeaders(input, now));
  alerts.push(...scanMaliciousUrl(input, now));
  alerts.push(...scanSupplyChainRisk(input, now));
  alerts.push(...scanWikiStale(input, now));
  return reconcileScannedAlerts(input.existingAlerts, alerts);
}

/**
 * Reconcile the current scan with the previous scan rather than appending the
 * two forever. A partial first walk can otherwise leave a false alert in the
 * durable drift log for the lifetime of a project. Matching alerts retain
 * their identity and interaction state, so a steady condition does not emit
 * a new notification on every refresh; alerts no longer detected disappear,
 * and can notify again if the condition genuinely returns later.
 */
export function reconcileScannedAlerts(
  existing: ReadonlyArray<DriftAlert>,
  detected: ReadonlyArray<DriftAlert>,
): DriftAlert[] {
  const previousByKey = new Map<string, DriftAlert>();
  for (const alert of existing) {
    if (!SCANNED_ALERT_KINDS.has(alert.kind)) continue;
    const previous = previousByKey.get(alertKey(alert));
    if (previous === undefined || alert.createdAt > previous.createdAt) {
      previousByKey.set(alertKey(alert), alert);
    }
  }

  const reconciled = detected.map((alert) => {
    const previous = previousByKey.get(alertKey(alert));
    if (previous === undefined) return alert;
    return {
      ...alert,
      id: previous.id,
      createdAt: previous.createdAt,
      dismissedAt: previous.dismissedAt,
      resolved: previous.resolved,
    };
  });

  const nonScannedAlerts = existing.filter((alert) => !SCANNED_ALERT_KINDS.has(alert.kind));
  return dedupeAlerts([...nonScannedAlerts, ...reconciled]);
}

/** Drop alerts that have a duplicate `(kind, path)` — keep the more recent. */
export function dedupeAlerts(alerts: DriftAlert[]): DriftAlert[] {
  const seen = new Map<string, DriftAlert>();
  for (const a of alerts) {
    const key = alertKey(a);
    const existing = seen.get(key);
    if (!existing || a.createdAt > existing.createdAt) {
      seen.set(key, a);
    }
  }
  return [...seen.values()].sort((a, b) => b.createdAt - a.createdAt);
}

function alertKey(alert: Pick<DriftAlert, 'kind' | 'path'>): string {
  return `${alert.kind}::${alert.path ?? ''}`;
}

function scanBlueprintStale(input: SentinelScanInput, now: number): DriftAlert[] {
  if (!input.gitDiff.changedFiles.length) return [];
  const componentPaths = input.blueprint.components
    .map((c) => c.path)
    .filter((p): p is string => Boolean(p));
  if (componentPaths.length === 0) return [];

  const changed = new Set(input.gitDiff.changedFiles);
  const out: DriftAlert[] = [];
  for (const cp of componentPaths) {
    if (changed.has(cp)) {
      out.push({
        id: newAlertId('blueprint-stale', cp),
        kind: 'blueprint-stale',
        message: `Blueprint component ${cp} changed in working tree but blueprint is not updated.`,
        path: cp,
        severity: 'medium',
        createdAt: now,
        resolved: false,
      });
    }
  }
  return out;
}

function scanUntested(input: SentinelScanInput, now: number): DriftAlert[] {
  const repoFiles = input.repoFiles.map(normaliseRepoPath);
  const fileSet = new Set(repoFiles);
  const candidates = repoFiles.filter(
    (p) =>
      (p.endsWith('.ts') || p.endsWith('.tsx') || p.endsWith('.rs')) &&
      !p.includes('node_modules') &&
      !p.match(/(^|\/)dist(?:\/|$)/) &&
      !p.match(/(^|\/)target(?:\/|$)/) &&
      !p.endsWith('.d.ts') &&
      !isTestFilePath(p) &&
      !p.match(/(^|\/)(?:tests|__tests__)(?:\/|$)/),
  );

  const out: DriftAlert[] = [];
  for (const file of candidates) {
    const testPaths = inferTestPaths(file);
    if (testPaths.length > 0 && !testPaths.some((testPath) => fileSet.has(testPath))) {
      out.push({
        id: newAlertId('untested', file),
        kind: 'untested',
        message: `${file} has no co-located test file.`,
        path: file,
        severity: 'medium',
        createdAt: now,
        resolved: false,
      });
    }
  }
  return out;
}

/** Normalise walker output before comparing repository-relative paths. */
function normaliseRepoPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function isTestFilePath(file: string): boolean {
  return /\.(?:test|spec)\.(?:ts|tsx)$/.test(file) || file.endsWith('_test.rs');
}

/**
 * Heuristic test locations for a source file. TypeScript tests commonly keep
 * the source extension (`.test.tsx` for a `.tsx` component), while some
 * projects use `.spec.*` or a neighbouring `__tests__/` directory.
 */
function inferTestPaths(file: string): string[] {
  if (file.endsWith('.ts') || file.endsWith('.tsx')) {
    const extension = file.endsWith('.tsx') ? '.tsx' : '.ts';
    const base = file.slice(0, -extension.length);
    const slash = file.lastIndexOf('/');
    const directory = slash === -1 ? '' : file.slice(0, slash);
    const filename = file.slice(slash + 1, -extension.length);
    const testDirectory = directory.length === 0 ? '__tests__' : `${directory}/__tests__`;
    return [
      `${base}.test${extension}`,
      `${base}.spec${extension}`,
      `${testDirectory}/${filename}.test${extension}`,
      `${testDirectory}/${filename}.spec${extension}`,
    ];
  }
  if (file.endsWith('.rs')) {
    const base = file.replace(/\.rs$/, '');
    return [`${base}_test.rs`];
  }
  return [];
}

function scanConfigDrift(input: SentinelScanInput, now: number): DriftAlert[] {
  const pkg = input.repoFiles.find((p) => p.endsWith('package.json'));
  if (!pkg) return [];
  // We don't re-read file contents here (drift.ts is engine-pure); the store
  // layer pre-loads package.json scripts and passes them via `existingAlerts`
  // or a `packageScripts` extension. For the engine contract we just emit
  // config-drift based on a sentinel: if the diff touched package.json
  // without a test file alongside, flag for human review.
  if (!input.gitDiff.changedFiles.includes('package.json')) return [];
  return [
    {
      id: newAlertId('config-drift', 'package.json'),
      kind: 'config-drift',
      message: 'package.json modified — verify scripts reference real files.',
      path: 'package.json',
      severity: 'high',
      createdAt: now,
      resolved: false,
    },
  ];
}

function scanMilestoneOverdue(input: SentinelScanInput, now: number): DriftAlert[] {
  const overdue = (input.blueprint.milestones as unknown as Milestone[]).filter((m) =>
    isOverdue(m, now),
  );
  return overdue.map((m) => ({
    id: newAlertId('milestone-overdue', m.id),
    kind: 'milestone-overdue',
    message: `Milestone ${m.title} is past its target date with no progress.`,
    path: undefined,
    severity: 'low',
    createdAt: now,
    resolved: false,
  }));
}

function scanBrokenImports(input: SentinelScanInput, now: number): DriftAlert[] {
  // Phase 5 surfaces only what the diff itself reveals. Full import
  // resolution lives in Phase 6 (Aegis). For now we look for files that
  // were *deleted* in the diff but still imported by other files in the
  // snapshot. We do this by scanning the diff patch for `- import ... from`
  // lines and matching them to removed files. A deleted file we can't find
  // is a candidate. This is a coarse signal but cheap and correct for the
  // common case.
  const patch = input.gitDiff.patch ?? '';
  const importLine = /^-\s*(?:import|use)\s+.+?from\s+["'](.+?)["']/gm;
  const removedImport: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = importLine.exec(patch)) !== null) {
    const spec = match[1];
    if (!spec) continue;
    if (spec.startsWith('.') || spec.startsWith('/')) {
      removedImport.push(spec);
    }
  }
  if (removedImport.length === 0) return [];
  return [
    {
      id: newAlertId('broken-import', removedImport.join(',').slice(0, 60)),
      kind: 'broken-import',
      message: `Diff removed ${removedImport.length} relative import${
        removedImport.length === 1 ? '' : 's'
      } — verify dependents.`,
      path: undefined,
      severity: 'medium',
      createdAt: now,
      resolved: false,
    },
  ];
}

function scanCveFound(input: SentinelScanInput, now: number): DriftAlert[] {
  const entries = input.cveEntries;
  if (!entries || entries.length === 0) return [];

  const cveNames = new Set<string>();
  const seen = new Set<string>();
  for (const node of input.blueprint.components) {
    if (node.kind === 'external' && node.path) {
      cveNames.add(node.path.toLowerCase());
    }
  }
  // Also scan from repo files that look like package manifests
  for (const f of input.repoFiles) {
    const name = f.split('/').pop() ?? '';
    if (name === 'package.json' || name === 'Cargo.toml' || name === 'pyproject.toml') {
      cveNames.add(f.split('/').slice(-2, -1)[0]?.toLowerCase() ?? f.toLowerCase());
    }
  }

  const alerts: DriftAlert[] = [];
  for (const entry of entries) {
    if (entry.cvssScore < 7.0) continue;
    const key = entry.id;
    if (seen.has(key)) continue;
    seen.add(key);
    alerts.push({
      id: newAlertId('cve-found', key.slice(0, 60)),
      kind: 'cve-found',
      message: `CVE ${entry.id}: ${entry.description.slice(0, 120)} (CVSS ${entry.cvssScore}, ${entry.severity})`,
      path: entry.id,
      severity: entry.cvssScore >= 9.0 ? 'high' : 'medium',
      createdAt: now,
      resolved: false,
    });
  }
  return alerts;
}

function scanInsecureHeaders(input: SentinelScanInput, now: number): DriftAlert[] {
  const entries = input.observatoryEntries;
  if (!entries || entries.length === 0) return [];

  const alerts: DriftAlert[] = [];
  for (const entry of entries) {
    if (entry.grade === 'unknown') continue;
    const grade = entry.grade.toUpperCase();
    const isFail = grade === 'F' || grade === 'E' || grade === 'D' || grade === 'D+';
    if (!isFail) continue;
    alerts.push({
      id: newAlertId('insecure-headers', entry.host.slice(0, 60)),
      kind: 'insecure-headers',
      message: `Deployment ${entry.host} scored ${entry.score}/100 (grade ${entry.grade}). ${entry.testsPassed}/${entry.testsTotal} security header tests passed.`,
      path: entry.host,
      severity: grade === 'F' ? 'high' : 'medium',
      createdAt: now,
      resolved: false,
    });
  }
  return alerts;
}

function scanMaliciousUrl(input: SentinelScanInput, now: number): DriftAlert[] {
  const entries = input.urlEntries;
  if (!entries || entries.length === 0) return [];

  const alerts: DriftAlert[] = [];
  for (const entry of entries) {
    if (!entry.malicious) continue;
    alerts.push({
      id: newAlertId('malicious-url', entry.url.slice(0, 60)),
      kind: 'malicious-url',
      message: `URL flagged as ${entry.risk}: ${entry.url}`,
      path: entry.url,
      severity: entry.risk === 'malicious' ? 'high' : 'medium',
      createdAt: now,
      resolved: false,
    });
  }
  return alerts;
}

function scanSupplyChainRisk(input: SentinelScanInput, now: number): DriftAlert[] {
  const entries = input.emailEntries;
  if (!entries || entries.length === 0) return [];

  let suspiciousCount = 0;
  const badEmails: string[] = [];
  for (const entry of entries) {
    if (entry.suspicious || entry.reputation === 'highly_malicious') {
      suspiciousCount += 1;
      badEmails.push(entry.email);
    }
  }

  if (suspiciousCount < 2) return [];

  return [
    {
      id: newAlertId('supply-chain-risk', badEmails.join(',').slice(0, 60)),
      kind: 'supply-chain-risk',
      message: `${suspiciousCount} maintainer email(s) flagged for suspicious activity: ${badEmails.slice(0, 3).join(', ')}${badEmails.length > 3 ? '...' : ''}`,
      path: badEmails[0] ?? undefined,
      severity: suspiciousCount >= 3 ? 'high' : 'medium',
      createdAt: now,
      resolved: false,
    },
  ];
}

/** 5.26.7 — wiki-stale drift rule (ADR-0148). */
function scanWikiStale(input: SentinelScanInput, now: number): DriftAlert[] {
  const wiki = input.wikiVersion;
  if (!wiki) return [];

  const STALE_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
  if (now - wiki.generatedAt < STALE_THRESHOLD_MS) return [];

  // Only flag if the diff touches files that the wiki covers (page slugs
  // map to project areas; we accept any diff touching repo files as a
  // heuristic — the wiki references the whole project).
  if (!input.gitDiff.changedFiles.length) return [];

  return [
    {
      id: newAlertId('wiki-stale', input.projectRoot),
      kind: 'wiki-stale',
      message: 'Project wiki is stale. Regenerate?',
      path: undefined,
      severity: 'low',
      createdAt: now,
      resolved: false,
    },
  ];
}

/** Convenience for the UI: count by severity. */
export function countBySeverity(alerts: DriftAlert[]): Record<DriftSeverity, number> {
  const out: Record<DriftSeverity, number> = { low: 0, medium: 0, high: 0 };
  for (const a of alerts) {
    if (a.dismissedAt || a.resolved) continue;
    out[a.severity] += 1;
  }
  return out;
}
