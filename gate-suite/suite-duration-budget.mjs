/** Wall-clock budgets for the named reference host, measured under concurrent gate load. */
export const REFERENCE_PROFILE = Object.freeze({
  platform: 'darwin',
  arch: 'arm64',
  logicalCpus: 10,
  baseline:
    '2026-11-03 full gate on the 10-core darwin arm64 host; desktop smoke re-measured 2026-11-26 after the visual matrix moved to Linux post-push',
  suites: {
    'pnpm test:scripts (scripts/*.test.mjs)': { measuredMs: 73964, budgetMs: 120000 },
    'pnpm test (workspace + companion PWA)': { measuredMs: 843205, budgetMs: 1080000 },
    'cargo clippy -- -D warnings': { measuredMs: 96900, budgetMs: 900000 },
    'cargo test': { measuredMs: 769265, budgetMs: 1080000 },
    'pnpm test:pre-push (desktop smoke)': { measuredMs: 186000, budgetMs: 300000 },
  },
});

/** Failed and skipped checks are not timing evidence. */
export function evaluateSuiteDurations(steps, profile = REFERENCE_PROFILE) {
  const failures = [];
  for (const step of steps) {
    const budget = profile.suites[step.name];
    if (!budget || step.status !== 'passed') continue;
    if (!Number.isFinite(step.durationMs) || step.durationMs < 0) {
      failures.push(`${step.name}: invalid duration`);
    } else if (step.durationMs > budget.budgetMs) {
      failures.push(
        `${step.name}: ${step.durationMs}ms exceeds ${budget.budgetMs}ms budget (baseline ${budget.measuredMs}ms)`,
      );
    }
  }
  return failures;
}

export function matchesReferenceHost(host, profile = REFERENCE_PROFILE) {
  return (
    !host.ci &&
    host.platform === profile.platform &&
    host.arch === profile.arch &&
    host.logicalCpus === profile.logicalCpus
  );
}
