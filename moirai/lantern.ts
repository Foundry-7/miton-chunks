/**
 * Codex — Lantern engine.
 *
 * Conversation feedback + doc coverage scoring + scan-to-signal translation.
 * Three signal sources per Vol II §30.10:
 *   - conversation: analyses the active chronicle when messageCount >= 10
 *   - scan:        turns `stale-doc` / `untested` DriftAlerts into signals
 *   - readme:      computes doc coverage and emits a signal if < 50%
 *
 * Pure functions. The store wires this to `useChronicleStore` for sessions.
 */

import { progressOf } from './moirai';
import type {
  DriftAlert,
  LanternKind,
  LanternPriority,
  LanternScanInput,
  LanternSignal,
  ReadmeScore,
} from './types';

let counter = 0;

function newSignalId(kind: LanternKind, evidence: string): string {
  counter += 1;
  return `lantern-${kind}-${slug(evidence)}-${counter}`;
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

export function scanLantern(input: LanternScanInput): LanternSignal[] {
  const signals: LanternSignal[] = [];
  signals.push(...fromConversation(input));
  signals.push(...fromScan(input));
  signals.push(...fromReadme(input));
  return reconcileScanSignals(input.existingSignals, signals);
}

/**
 * Scan-derived signals are a projection of the current drift list, not an
 * append-only history. Keep conversation/readme signals intact, but remove a
 * scan signal when its underlying alert is gone and retain its identity and
 * acted-on state while it remains.
 */
function reconcileScanSignals(
  existing: ReadonlyArray<LanternSignal>,
  detected: ReadonlyArray<LanternSignal>,
): LanternSignal[] {
  const previousByKey = new Map<string, LanternSignal>();
  for (const signal of existing) {
    if (signal.source !== 'scan') continue;
    const previous = previousByKey.get(signalKey(signal));
    if (previous === undefined || signal.createdAt > previous.createdAt) {
      previousByKey.set(signalKey(signal), signal);
    }
  }

  const scanSignals = detected
    .filter((signal) => signal.source === 'scan')
    .map((signal) => {
      const previous = previousByKey.get(signalKey(signal));
      if (previous === undefined) return signal;
      return {
        ...signal,
        id: previous.id,
        createdAt: previous.createdAt,
        actedOn: previous.actedOn,
      };
    });
  const retainedSignals = existing.filter((signal) => signal.source !== 'scan');
  const detectedNonScanSignals = detected.filter((signal) => signal.source !== 'scan');
  return dedupeSignals([...retainedSignals, ...scanSignals, ...detectedNonScanSignals]);
}

/** Drop signals with the same `(kind, evidence)` — keep the more recent. */
export function dedupeSignals(signals: LanternSignal[]): LanternSignal[] {
  const seen = new Map<string, LanternSignal>();
  for (const s of signals) {
    const key = signalKey(s);
    const existing = seen.get(key);
    if (!existing || s.createdAt > existing.createdAt) {
      seen.set(key, s);
    }
  }
  return [...seen.values()].sort((a, b) => b.createdAt - a.createdAt);
}

function signalKey(signal: Pick<LanternSignal, 'kind' | 'evidence'>): string {
  return `${signal.kind}::${signal.evidence}`;
}

// ---------------------------------------------------------------------------
// Source 1 — Conversation
// ---------------------------------------------------------------------------

function fromConversation(input: LanternScanInput): LanternSignal[] {
  const session = input.session;
  if (!session || session.messageCount < 10) return [];
  const out: LanternSignal[] = [];
  const now = input.now;

  // Window: last 20 user messages
  const userWindow = session.userMessages.slice(-20);
  const assistantWindow = session.assistantMessages.slice(-20);

  // 1. Refactor — three or more user messages that contain correction language.
  const correctionCount = userWindow.filter((m) =>
    /\b(doesn'?t work|broken|wrong|fix|revert|undo|broken|bug|error|fail|retry)\b/i.test(m.content),
  ).length;
  if (correctionCount >= 3) {
    out.push({
      id: newSignalId('refactor', `corrections-${correctionCount}`),
      kind: 'refactor',
      message: `${correctionCount} correction turns in the last 20 — consider refactoring for clarity.`,
      evidence: `${correctionCount} user corrections in last 20 turns`,
      source: 'conversation',
      priority: correctionCount >= 6 ? 'high' : 'medium',
      createdAt: now,
      actedOn: false,
    });
  }

  // 2. Complexity — user message expresses frustration, then a successful
  // reply appears: signals the work was harder than it needed to be.
  const lastUser = userWindow[userWindow.length - 1];
  const lastAssistant = assistantWindow[assistantWindow.length - 1];
  if (
    lastUser &&
    lastAssistant &&
    /\b(ugh|confusing|hard|why|complicated|hate this|frustrat)/i.test(lastUser.content) &&
    /(works|done|fixed|complete|solved)/i.test(lastAssistant.content)
  ) {
    out.push({
      id: newSignalId('complexity', 'frustration-then-success'),
      kind: 'complexity',
      message:
        'User expressed frustration before the assistant succeeded — possible complexity hotspot.',
      evidence: `user: "${truncate(lastUser.content, 80)}" → assistant: "${truncate(lastAssistant.content, 80)}"`,
      source: 'conversation',
      priority: 'medium',
      createdAt: now,
      actedOn: false,
    });
  }

  // 3. Test-gap — user asks about behaviour / correctness without tests
  // being mentioned. Heuristic: question about behaviour + 0 assistant
  // replies contain the word "test" or "spec".
  const testMentions = assistantWindow.filter((m) =>
    /\b(test|spec|assert|expect)\b/i.test(m.content),
  ).length;
  const correctnessQ = userWindow.filter((m) =>
    /\b(should|will|does|can|is it|works?)\b.*\?/i.test(m.content),
  ).length;
  if (correctnessQ >= 4 && testMentions === 0) {
    out.push({
      id: newSignalId('test-gap', `${correctnessQ}q-no-tests`),
      kind: 'test-gap',
      message: `${correctnessQ} behaviour questions with no test references — add tests for the code being discussed.`,
      evidence: `${correctnessQ} questions, 0 test mentions`,
      source: 'conversation',
      priority: 'medium',
      createdAt: now,
      actedOn: false,
    });
  }

  return out;
}

function truncate(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

// ---------------------------------------------------------------------------
// Source 2 — Scan (drift alerts → signals)
// ---------------------------------------------------------------------------

function fromScan(input: LanternScanInput): LanternSignal[] {
  const out: LanternSignal[] = [];
  const now = input.now;
  for (const a of input.drift) {
    if (a.dismissedAt || a.resolved) continue;
    const signal = driftToSignal(a, now);
    if (signal) out.push(signal);
  }
  return out;
}

function driftToSignal(a: DriftAlert, now: number): LanternSignal | null {
  const kind: LanternKind | null =
    a.kind === 'stale-doc'
      ? 'doc-stale'
      : a.kind === 'untested'
        ? 'test-gap'
        : a.kind === 'blueprint-stale'
          ? 'refactor'
          : a.kind === 'broken-import'
            ? 'type-error'
            : a.kind === 'config-drift'
              ? 'convention-violation'
              : null;
  if (!kind) return null;
  return {
    id: newSignalId(kind, a.path ?? a.id),
    kind,
    message: a.message,
    evidence: a.path ?? a.message,
    source: 'scan',
    priority: mapSeverity(a.severity),
    createdAt: now,
    actedOn: false,
  };
}

function mapSeverity(s: DriftAlert['severity']): LanternPriority {
  if (s === 'high') return 'high';
  if (s === 'medium') return 'medium';
  return 'low';
}

// ---------------------------------------------------------------------------
// Source 3 — Readme / doc coverage
// ---------------------------------------------------------------------------

const STALE_THRESHOLD_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export function scoreReadme(
  files: { path: string; mtimeMs: number; content: string }[],
  now: number,
): ReadmeScore {
  const candidates = files.filter(
    (f) =>
      (f.path.endsWith('.ts') || f.path.endsWith('.tsx') || f.path.endsWith('.rs')) &&
      !f.path.includes('node_modules') &&
      !f.path.match(/(^|\/)dist(\/|$)/) &&
      !f.path.match(/(^|\/)target(\/|$)/) &&
      !f.path.endsWith('.test.ts') &&
      !f.path.endsWith('.test.tsx') &&
      !f.path.endsWith('_test.rs'),
  );
  if (candidates.length === 0) {
    return { totalFiles: 0, documented: 0, ratio: 1, stalePaths: [] };
  }
  let documented = 0;
  const stalePaths: string[] = [];
  for (const f of candidates) {
    const hasDoc = /\b(\/\*\*|\/\/\/|@param|@returns?|@throws|@example)|^\/\*\*/.test(f.content);
    if (hasDoc) documented += 1;
    if (now - f.mtimeMs > STALE_THRESHOLD_MS && !hasDoc) {
      stalePaths.push(f.path);
    }
  }
  const ratio = documented / candidates.length;
  return { totalFiles: candidates.length, documented, ratio, stalePaths };
}

function fromReadme(input: LanternScanInput): LanternSignal[] {
  const score = input.readmeScore ?? scoreReadme(input.repoFiles ?? [], input.now);
  if (score.totalFiles === 0) return [];
  if (score.ratio >= 0.5) return [];
  const out: LanternSignal[] = [
    {
      id: newSignalId('doc-stale', `coverage-${Math.round(score.ratio * 100)}`),
      kind: 'doc-stale',
      message: `Doc coverage ${Math.round(score.ratio * 100)}% (${score.documented}/${score.totalFiles}) — add JSDoc/rustdoc to public surfaces.`,
      evidence: `${score.totalFiles} files, ${score.documented} documented`,
      source: 'readme',
      priority: score.ratio < 0.25 ? 'high' : 'medium',
      createdAt: input.now,
      actedOn: false,
    },
  ];
  for (const path of score.stalePaths.slice(0, 3)) {
    out.push({
      id: newSignalId('doc-stale', `stale-${path}`),
      kind: 'doc-stale',
      message: `${path} is older than 30 days and has no doc comments.`,
      evidence: path,
      source: 'readme',
      priority: 'low',
      createdAt: input.now,
      actedOn: false,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Cross-cutting — milestone-progress derivation
// ---------------------------------------------------------------------------

/** Re-export from moirai for callers that don't want to import both modules. */
export { progressOf };
