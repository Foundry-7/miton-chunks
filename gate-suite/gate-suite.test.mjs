import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  assertPushAttestation,
  captureWorktreeFingerprint,
  gateFailureDetail,
  assertWorktreeQuiescent,
  isWorkerRelevant,
  listChangedPaths,
  listPushChangedPaths,
  parseGateArgs,
  parseGitPathList,
  parsePrePushTuples,
  PRE_PUSH_UNTRACKED_POLICY,
  runGateSuite,
  runHeavyTracksSequentially,
  browsersAvailable,
  buildGateStatusSnapshot,
  GATE_STATUS_RELATIVE_PATH,
  gateStatusAbsolutePath,
  isCompanionWebRelevant,
  isDesktopBundleRelevant,
  isDocsRelevant,
  isCatalogueRelevant,
  isDependencyAuditRelevant,
  isRustRelevant,
  isSignatureUiRelevant,
  materialiseSecretScanRoot,
  pathMatchesAny,
  requiresFullTurbo,
  resolveCargoTargetDir,
  resolvePrePushPort,
  resolvePlaywrightBrowsersPath,
  resolvePlaywrightHostPlatformOverride,
  RUST_PATH_PATTERNS,
  selectPrePushUpdates,
  SIGNATURE_UI_PATH_PATTERNS,
  turboAffectedFilter,
  writeGateStatusFile,
  withoutGitRepoEnv,
} from './gate-suite.mjs';

describe('heavy track scheduling', () => {
  it('never overlaps Rust and browser-heavy tracks', async () => {
    const events = [];
    let active = 0;
    let maxActive = 0;
    const track = (name) => async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      events.push(`${name}:start`);
      await Promise.resolve();
      events.push(`${name}:end`);
      active -= 1;
    };
    await runHeavyTracksSequentially([track('rust'), track('typescript')], 'darwin');
    assert.equal(maxActive, 1);
    assert.deepEqual(events, ['rust:start', 'rust:end', 'typescript:start', 'typescript:end']);
  });

  it('keeps the Windows TypeScript-first order', async () => {
    const events = [];
    await runHeavyTracksSequentially(
      [
        async () => {
          events.push('rust');
        },
        async () => {
          events.push('typescript');
        },
      ],
      'win32',
    );
    assert.deepEqual(events, ['typescript', 'rust']);
  });
});

describe('gate worktree quiescence', () => {
  it('detects tracked, staged, untracked and HEAD changes while ignoring local caches', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'miton-quiescence-'));
    const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
    try {
      git('init', '-q');
      writeFileSync(join(repo, '.gitignore'), 'cache/\n');
      writeFileSync(join(repo, 'tracked.txt'), 'initial\n');
      git('add', '.');
      git(
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '-qm',
        'initial',
      );
      mkdirSync(join(repo, 'cache'));
      const initial = await captureWorktreeFingerprint(repo);
      writeFileSync(join(repo, 'cache', 'generated.txt'), 'ignored');
      await assertWorktreeQuiescent(repo, initial);
      // Git may intentionally skip stat checks for a tracked file. The guard
      // must still see its real bytes rather than trusting a clean status.
      git('update-index', '--assume-unchanged', 'tracked.txt');
      const assumed = await captureWorktreeFingerprint(repo);
      writeFileSync(join(repo, 'tracked.txt'), 'masked edit\n');
      await assert.rejects(assertWorktreeQuiescent(repo, assumed), /changed during/);
      writeFileSync(join(repo, 'tracked.txt'), 'initial\n');
      git('update-index', '--no-assume-unchanged', 'tracked.txt');
      writeFileSync(join(repo, 'tracked.txt'), 'changed\n');
      await assert.rejects(assertWorktreeQuiescent(repo, initial), /changed during/);
      const edited = await captureWorktreeFingerprint(repo);
      git('add', 'tracked.txt');
      await assert.rejects(assertWorktreeQuiescent(repo, edited), /changed during/);
      const staged = await captureWorktreeFingerprint(repo);
      writeFileSync(join(repo, 'new.txt'), 'first');
      await assert.rejects(assertWorktreeQuiescent(repo, staged), /changed during/);
      const untracked = await captureWorktreeFingerprint(repo);
      writeFileSync(join(repo, 'new.txt'), 'other');
      await assert.rejects(assertWorktreeQuiescent(repo, untracked), /changed during/);
      rmSync(join(repo, 'new.txt'));
      const beforeCommit = await captureWorktreeFingerprint(repo);
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'next');
      await assert.rejects(assertWorktreeQuiescent(repo, beforeCommit), /changed during/);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it(
    'fails the suite and its status if a gate edits a tracked input',
    { skip: process.platform === 'win32' },
    async () => {
      const repo = mkdtempSync(join(tmpdir(), 'miton-quiescence-gate-'));
      const bins = mkdtempSync(join(tmpdir(), 'miton-quiescence-bin-'));
      const savedPath = process.env.PATH;
      const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
      try {
        git('init', '-q');
        writeFileSync(join(repo, '.gitignore'), '.miton/cache/\n');
        writeFileSync(join(repo, 'pnpm-lock.yaml'), 'fixture');
        writeFileSync(join(repo, 'Cargo.lock'), 'fixture');
        writeFileSync(join(repo, 'tracked.txt'), 'before');
        git('add', '.');
        git(
          '-c',
          'user.name=Test',
          '-c',
          'user.email=test@example.invalid',
          'commit',
          '-qm',
          'initial',
        );
        writeFileSync(
          join(bins, 'pnpm'),
          "#!/bin/sh\nmkdir -p .miton/cache\nprintf '%s' \"$*\" > .miton/cache/pnpm-args\nprintf 'changed' > tracked.txt\nprintf 'live unit progress\\n'\n",
        );
        chmodSync(join(bins, 'pnpm'), 0o755);
        process.env.PATH = `${bins}:${savedPath ?? ''}`;
        let output = '';
        const sink = {
          write(chunk) {
            output += chunk;
          },
        };
        const result = await runGateSuite({
          root: repo,
          cargoDir: repo,
          unitOnly: true,
          stdout: sink,
          stderr: sink,
        });
        assert.match(readFileSync(join(repo, '.miton/cache/pnpm-args'), 'utf8'), /test:workspace/);
        assert.match(output, /live unit progress/);
        assert.equal(result.ok, false);
        assert.equal(result.exitCode, 1);
        assert.equal(
          result.steps.find((step) => step.name === 'worktree quiescence')?.status,
          'failed',
        );
        assert.equal(
          JSON.parse(readFileSync(join(repo, GATE_STATUS_RELATIVE_PATH), 'utf8')).status,
          'failed',
        );
      } finally {
        if (savedPath === undefined) delete process.env.PATH;
        else process.env.PATH = savedPath;
        rmSync(repo, { recursive: true, force: true });
        rmSync(bins, { recursive: true, force: true });
      }
    },
  );
});

describe('gate failure diagnostics', () => {
  it('keeps the bounded end of stdout and stderr where failures are reported', () => {
    const detail = gateFailureDetail({
      stdout: `start ${'x'.repeat(12_000)}\nFAILED: actual test`,
      stderr: 'provider stderr',
    });
    assert.match(detail, /FAILED: actual test/);
    assert.match(detail, /provider stderr/);
    assert.ok(detail.length < 10_000);
    const earlyFailure = gateFailureDetail({
      stdout: `\u001b[31m FAIL\u001b[0m cli.test.ts > case\nAssertionError: expected true\n${'noise\n'.repeat(3000)}`,
    });
    assert.match(earlyFailure, /cli.test.ts > case/);
    assert.match(earlyFailure, /AssertionError: expected true/);
  });
});

describe('secret scan paths', () => {
  it('splits a NUL-delimited git path list', () => {
    assert.deepEqual(parseGitPathList('apps/a.ts\0.env\0'), ['apps/a.ts', '.env']);
    assert.deepEqual(parseGitPathList(''), []);
  });

  it('links commitable files and skips paths that leave the repo', () => {
    const repo = mkdtempSync(join(tmpdir(), 'miton-secret-repo-'));
    const scan = mkdtempSync(join(tmpdir(), 'miton-secret-scan-'));
    try {
      mkdirSync(join(repo, 'apps'), { recursive: true });
      writeFileSync(join(repo, 'apps', 'keep.ts'), 'export const keep = true;\n');
      materialiseSecretScanRoot(
        repo,
        ['apps/keep.ts', '.env', '../outside', '/etc/passwd', 'missing.ts'],
        scan,
      );
      assert.equal(
        readFileSync(join(scan, 'apps', 'keep.ts'), 'utf8'),
        'export const keep = true;\n',
      );
      assert.equal(existsSync(join(scan, '.env')), false);
      assert.equal(existsSync(join(scan, 'outside')), false);
      assert.equal(existsSync(join(scan, 'missing.ts')), false);
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(scan, { recursive: true, force: true });
    }
  });
});

describe('pre-push tuple parsing and attestation', () => {
  const localSha = 'a'.repeat(40);
  const remoteSha = 'b'.repeat(40);
  const zeroSha = '0'.repeat(40);

  it('parses update and deletion tuples and selects only pushed commits', () => {
    const tuples = parsePrePushTuples(
      [
        `refs/heads/feature ${localSha} refs/heads/feature ${remoteSha}`,
        `(delete) ${zeroSha} refs/heads/old ${remoteSha}`,
        `refs/heads/new ${localSha} refs/heads/new ${zeroSha}`,
        '',
      ].join('\r\n'),
    );

    assert.deepEqual(tuples, [
      {
        localRef: 'refs/heads/feature',
        localSha,
        remoteRef: 'refs/heads/feature',
        remoteSha,
      },
      {
        localRef: '(delete)',
        localSha: zeroSha,
        remoteRef: 'refs/heads/old',
        remoteSha,
      },
      {
        localRef: 'refs/heads/new',
        localSha,
        remoteRef: 'refs/heads/new',
        remoteSha: zeroSha,
      },
    ]);
    assert.deepEqual(
      selectPrePushUpdates(tuples).map((tuple) => tuple.remoteRef),
      ['refs/heads/feature', 'refs/heads/new'],
    );
  });

  it('forwards Git stdin to the push-aware runner without invoking cargo clean', () => {
    const repo = mkdtempSync(join(tmpdir(), 'miton-pre-push-hook-'));
    const bins = mkdtempSync(join(tmpdir(), 'miton-pre-push-hook-bin-'));
    const savedPath = process.env.PATH;
    try {
      execFileSync('git', ['init', '-q'], { cwd: repo });
      mkdirSync(join(repo, '.husky'));
      const hook = join(repo, '.husky/pre-push');
      writeFileSync(hook, readFileSync(new URL('../.husky/pre-push', import.meta.url), 'utf8'));
      writeFileSync(
        join(bins, 'node'),
        '#!/bin/sh\nprintf "%s\\n" "$*" > node-args\ncat > node-stdin\n',
      );
      writeFileSync(join(bins, 'cargo'), '#!/bin/sh\ntouch cargo-called\n');
      chmodSync(join(bins, 'node'), 0o755);
      chmodSync(join(bins, 'cargo'), 0o755);
      const input = `refs/heads/main ${localSha} refs/heads/main ${remoteSha}\n`;
      const env = { ...process.env, PATH: `${bins}:${savedPath ?? ''}` };
      delete env.MITON_GATE_FULL;

      execFileSync('sh', [hook], { cwd: repo, input, env });
      assert.equal(
        readFileSync(join(repo, 'node-args'), 'utf8').trim(),
        'scripts/gate-suite.mjs --affected --pre-push',
      );
      assert.equal(readFileSync(join(repo, 'node-stdin'), 'utf8'), input);
      assert.equal(existsSync(join(repo, 'cargo-called')), false);

      execFileSync('sh', [hook], {
        cwd: repo,
        input,
        env: { ...env, MITON_GATE_FULL: '1' },
      });
      assert.equal(
        readFileSync(join(repo, 'node-args'), 'utf8').trim(),
        'scripts/gate-suite.mjs --full --pre-push',
      );
      assert.equal(existsSync(join(repo, 'cargo-called')), false);
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(bins, { recursive: true, force: true });
    }
  });

  it('rejects empty, malformed and invalid-object-id input', () => {
    assert.throws(() => parsePrePushTuples(' \n'), /no pre-push ref updates/i);
    assert.throws(
      () => parsePrePushTuples(`refs/heads/main ${localSha} refs/heads/main`),
      /line 1.*four fields/i,
    );
    assert.throws(
      () => parsePrePushTuples(`refs/heads/main not-a-sha refs/heads/main ${remoteSha}`),
      /line 1.*object id/i,
    );
    assert.throws(
      () => parsePrePushTuples(`refs/heads/main ${localSha} refs/heads/main ${'c'.repeat(64)}`),
      /line 1.*same length/i,
    );
  });

  it('passes deletion-only pushes without requiring gate prerequisites', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'miton-pre-push-delete-'));
    try {
      execFileSync('git', ['init', '-q'], { cwd: repo });
      let output = '';
      const sink = {
        write(chunk) {
          output += chunk;
        },
      };
      const result = await runGateSuite({
        root: repo,
        prePush: true,
        pushTuples: parsePrePushTuples(`(delete) ${zeroSha} refs/heads/old ${remoteSha}\n`),
        dry: true,
        stdout: sink,
        stderr: sink,
      });
      assert.equal(result.ok, true);
      assert.equal(result.exitCode, 0);
      assert.deepEqual(result.steps, []);
      assert.match(output, /deletion-only ref update/i);
      const status = JSON.parse(readFileSync(join(repo, GATE_STATUS_RELATIVE_PATH), 'utf8'));
      assert.equal(status.status, 'passed');
      assert.equal(status.base, '(deletion only)');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('requires the exact HEAD and a clean tracked worktree while allowing untracked files', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'miton-push-attestation-'));
    const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
    try {
      git('init', '-q');
      writeFileSync(join(repo, '.gitignore'), 'ignored/\n');
      writeFileSync(join(repo, 'tracked.txt'), 'initial\n');
      git('add', '.');
      git(
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '-qm',
        'initial',
      );
      const head = git('rev-parse', 'HEAD').toString().trim();
      writeFileSync(join(repo, 'untracked.txt'), 'not pushed\n');
      mkdirSync(join(repo, 'ignored'));
      writeFileSync(join(repo, 'ignored', 'local.txt'), 'not pushed\n');

      await assertPushAttestation(repo, head);
      assert.match(PRE_PUSH_UNTRACKED_POLICY, /untracked.*allowed/i);
      assert.match(PRE_PUSH_UNTRACKED_POLICY, /secret.scan/i);

      writeFileSync(join(repo, 'tracked.txt'), 'dirty\n');
      await assert.rejects(assertPushAttestation(repo, head), /tracked worktree is dirty/i);
      git('checkout', '--', 'tracked.txt');
      writeFileSync(join(repo, 'tracked.txt'), 'staged\n');
      git('add', 'tracked.txt');
      await assert.rejects(assertPushAttestation(repo, head), /tracked worktree is dirty/i);
      git('reset', '--hard', '-q', 'HEAD');
      rmSync(join(repo, 'tracked.txt'));
      await assert.rejects(assertPushAttestation(repo, head), /tracked worktree is dirty/i);
      git('checkout', '--', 'tracked.txt');
      git('update-index', '--assume-unchanged', 'tracked.txt');
      writeFileSync(join(repo, 'tracked.txt'), 'masked edit\n');
      await assert.rejects(assertPushAttestation(repo, head), /cannot be attested/i);
      writeFileSync(join(repo, 'tracked.txt'), 'initial\n');
      git('update-index', '--no-assume-unchanged', 'tracked.txt');

      await assert.rejects(assertPushAttestation(repo, 'f'.repeat(40)), /does not match HEAD/i);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('diffs the exact remote base to local SHA with NUL-separated, no-rename paths', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'miton-push-paths-'));
    const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
    try {
      git('init', '-q');
      writeFileSync(join(repo, 'old name.ts'), 'before\n');
      git('add', '.');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'base');
      const base = git('rev-parse', 'HEAD').toString().trim();
      // Rename through the index: Windows file systems cannot hold a newline in a file name, but git
      // history can, and that path is what the NUL-separated diff must survive. core.protectNTFS
      // (on in Git for Windows) refuses such names; this repository is throwaway.
      const blob = git('rev-parse', 'HEAD:old name.ts').trim();
      git('rm', '-q', '--cached', 'old name.ts');
      git(
        '-c',
        'core.protectNTFS=false',
        'update-index',
        '--add',
        '--cacheinfo',
        `100644,${blob},new\nname.ts`,
      );
      git(
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '-qm',
        'rename',
      );
      const head = git('rev-parse', 'HEAD').toString().trim();

      assert.deepEqual((await listPushChangedPaths(repo, head, base)).sort(), [
        'new\nname.ts',
        'old name.ts',
      ]);
      assert.deepEqual((await listChangedPaths(repo, base)).sort(), [
        'new\nname.ts',
        'old name.ts',
      ]);

      writeFileSync(join(repo, 'latest.ts'), 'latest\n');
      git('add', 'latest.ts');
      git(
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '-qm',
        'latest',
      );
      const latest = git('rev-parse', 'HEAD').toString().trim();
      assert.deepEqual(await listPushChangedPaths(repo, latest, head), ['latest.ts']);

      // New branch with origin/main diffs only against the merge-base, not the whole repo.
      git('update-ref', 'refs/remotes/origin/main', latest);
      writeFileSync(join(repo, 'feature.ts'), 'feature\n');
      git('add', 'feature.ts');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'feat');
      const feat = git('rev-parse', 'HEAD').toString().trim();
      assert.deepEqual(await listPushChangedPaths(repo, feat, zeroSha), ['feature.ts']);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe('parseGateArgs', () => {
  it('defaults to full turbo with smart-skip available', () => {
    const args = parseGateArgs([], {});
    assert.equal(args.affected, false);
    assert.equal(args.full, false);
    assert.equal(args.forceSignatureUi, false);
    assert.equal(args.base, 'origin/main');
  });

  it('honours --affected and --base', () => {
    const args = parseGateArgs(['--affected', '--base=main'], {});
    assert.equal(args.affected, true);
    assert.equal(args.base, 'main');
  });

  it('--full overrides --affected and forces signature UI', () => {
    const args = parseGateArgs(['--affected', '--full'], {});
    assert.equal(args.affected, false);
    assert.equal(args.full, true);
    assert.equal(args.forceSignatureUi, true);
  });

  it('reads MITON_GATE_* env overrides', () => {
    const args = parseGateArgs([], {
      MITON_GATE_AFFECTED: '1',
      MITON_GATE_BASE: 'origin/develop',
      MITON_GATE_NO_BROWSER: '1',
    });
    assert.equal(args.affected, true);
    assert.equal(args.base, 'origin/develop');
    assert.equal(args.noBrowser, true);
  });

  it('MITON_GATE_FULL wins over MITON_GATE_AFFECTED', () => {
    const args = parseGateArgs([], {
      MITON_GATE_AFFECTED: '1',
      MITON_GATE_FULL: '1',
    });
    assert.equal(args.affected, false);
    assert.equal(args.forceSignatureUi, true);
  });

  it('honours --unit-only and its env override', () => {
    assert.equal(parseGateArgs(['--unit-only'], {}).unitOnly, true);
    assert.equal(parseGateArgs([], { MITON_GATE_UNIT_ONLY: '1' }).unitOnly, true);
    assert.equal(parseGateArgs([], {}).unitOnly, false);
  });

  it('rejects incompatible or empty gate modes and an empty base', () => {
    assert.throws(() => parseGateArgs(['--rust-only', '--ts-only'], {}), /mutually exclusive/i);
    assert.throws(() => parseGateArgs(['--rust-only', '--unit-only'], {}), /incompatible/i);
    assert.throws(() => parseGateArgs(['--full', '--unit-only'], {}), /incompatible/i);
    assert.throws(() => parseGateArgs(['--pre-push', '--unit-only'], {}), /incompatible/i);
    assert.throws(() => parseGateArgs(['--base='], {}), /base must not be empty/i);
  });

  it('supports --continue for full diagnostics after a failure', () => {
    assert.equal(parseGateArgs(['--continue'], {}).continueOnFailure, true);
    assert.equal(parseGateArgs([], { MITON_GATE_CONTINUE: '1' }).continueOnFailure, true);
    assert.equal(parseGateArgs([], {}).continueOnFailure, false);
  });
});

describe('bundle-budget relevance (toolchain register T3)', () => {
  it('runs for desktop, package source and dependency-manifest changes', () => {
    assert.equal(isDesktopBundleRelevant(['apps/desktop/src/lib/ids.ts']), true);
    assert.equal(isDesktopBundleRelevant(['packages/shared/src/providers.ts']), true);
    assert.equal(isDesktopBundleRelevant(['package.json']), true);
    assert.equal(isDesktopBundleRelevant(['pnpm-lock.yaml']), true);
  });

  it('skips docs-, audit-, tooling- and native-shell-only pushes', () => {
    assert.equal(isDesktopBundleRelevant(['docs/progress_ledger.md']), false);
    assert.equal(isDesktopBundleRelevant(['scripts/finding-classification.mjs']), false);
    assert.equal(isDesktopBundleRelevant(['docs/audits/2026-08-08-deferred-task-audit.md']), false);
    assert.equal(isDesktopBundleRelevant(['apps/desktop/src-tauri/src/lib.rs']), false);
    assert.equal(isDesktopBundleRelevant(['apps/desktop/src-tauri/Cargo.toml']), false);
    assert.equal(isDesktopBundleRelevant(['apps/desktop/src-tauri/tauri.conf.json']), false);
  });
});

describe('path relevance helpers', () => {
  it('marks production desktop, shared UI and e2e paths as Signature UI relevant', () => {
    assert.equal(isSignatureUiRelevant(['apps/desktop/src/components/ui/Badge.tsx']), true);
    assert.equal(isSignatureUiRelevant(['apps/desktop/src/App.tsx']), true);
    assert.equal(isSignatureUiRelevant(['packages/ui/src/Button.tsx']), true);
    assert.equal(isSignatureUiRelevant(['packages/ui/tokens.css']), true);
    assert.equal(isSignatureUiRelevant(['packages/app-kit/src/tokens.ts']), true);
    assert.equal(isSignatureUiRelevant(['packages/e2e/tests/visual/signature-ui.spec.ts']), true);
    assert.equal(isSignatureUiRelevant(['docs/reference/ui-signature/DESIGN_AUTHORITY.md']), true);
  });

  it('does not treat test-only, docs-only, rust-only or non-UI package paths as relevant', () => {
    assert.equal(isSignatureUiRelevant(['docs/progress_ledger.md']), false);
    assert.equal(isSignatureUiRelevant(['apps/desktop/src-tauri/src/lib.rs']), false);
    assert.equal(isSignatureUiRelevant(['packages/shared/src/index.ts']), false);
    assert.equal(isSignatureUiRelevant(['apps/desktop/src/components/ui/Badge.test.tsx']), false);
    assert.equal(
      isSignatureUiRelevant(['apps/desktop/src/test/fixtures/PrimitiveSpecimen.tsx']),
      false,
    );
    assert.equal(isSignatureUiRelevant(['packages/ui/src/Button.test.tsx']), false);
    assert.equal(isSignatureUiRelevant(['packages/app-kit/src/tokens.test.ts']), false);
    assert.equal(isSignatureUiRelevant(['apps/desktop/src/declarations.d.ts']), false);
    assert.equal(
      isSignatureUiRelevant(['apps/desktop/src/components/__snapshots__/Badge.png']),
      false,
    );
    assert.equal(isSignatureUiRelevant(['scripts/capture-specimens.test.mjs']), false);
  });

  it('selects documentation gates for Markdown, docs assets and the lifecycle policy', () => {
    assert.equal(isDocsRelevant(['docs/architecture/data-flows.md']), true);
    assert.equal(isDocsRelevant(['AGENTS.md']), true);
    assert.equal(isDocsRelevant(['docs/reference/ui-signature/example.html']), true);
    assert.equal(isDocsRelevant(['scripts/docs-policy.json']), true);
    assert.equal(isDocsRelevant(['scripts/lint-doc-lifecycle.mjs']), true);
    assert.equal(isDocsRelevant(['apps/desktop/src/App.tsx']), false);
    assert.equal(isDocsRelevant(['packages/shared/src/index.ts']), false);
    assert.equal(isDocsRelevant([]), false);
  });

  it('marks src-tauri paths as Rust relevant', () => {
    assert.equal(isRustRelevant(['apps/desktop/src-tauri/src/commands/mod.rs']), true);
    assert.equal(isRustRelevant(['apps/desktop/src/App.tsx']), false);
  });

  it('marks every companion-web path and its root verifiers as gate relevant', () => {
    assert.equal(isCompanionWebRelevant(['apps/companion-web/package.json']), true);
    assert.equal(isCompanionWebRelevant(['apps/companion-web/package-lock.json']), true);
    assert.equal(
      isCompanionWebRelevant(['apps/companion-web/vendor/miton-companion-0.1.3.tgz']),
      true,
    );
    assert.equal(isCompanionWebRelevant(['apps/companion-web/app/relayClient.ts']), true);
    assert.equal(isCompanionWebRelevant(['scripts/audit-companion-privacy.mjs']), true);
    assert.equal(isCompanionWebRelevant(['scripts/verify-companion-web-lock.mjs']), true);
    assert.equal(isCompanionWebRelevant(['scripts/verify-companion-web-parity.mjs']), true);
    assert.equal(isCompanionWebRelevant(['scripts/verify-companion-web-parity.test.mjs']), true);
    assert.equal(isCompanionWebRelevant(['packages/companion/src/transportPlan.ts']), true);
    assert.equal(isCompanionWebRelevant(['.github/dependabot.yml']), true);
  });

  it('does not treat unrelated workspace paths as companion-web relevant', () => {
    assert.equal(isCompanionWebRelevant(['pnpm-lock.yaml']), false);
    assert.equal(isCompanionWebRelevant(['apps/desktop/package.json']), false);
  });

  it('pathMatchesAny normalises backslashes', () => {
    assert.equal(pathMatchesAny('apps\\desktop\\src\\App.tsx', SIGNATURE_UI_PATH_PATTERNS), true);
    assert.equal(pathMatchesAny('apps\\desktop\\src-tauri\\src\\lib.rs', RUST_PATH_PATTERNS), true);
  });
});

describe('network audit selection', () => {
  it('runs dependency audits for lockfiles, manifests, patches and audit tooling', () => {
    for (const path of [
      'pnpm-lock.yaml',
      'package.json',
      'apps/desktop/src-tauri/Cargo.lock',
      'patches/metro.patch',
      'scripts/audit-deps.mjs',
    ]) {
      assert.equal(isDependencyAuditRelevant([path]), true, path);
    }
    assert.equal(isDependencyAuditRelevant(['apps/companion-web/package-lock.json']), false);
    assert.equal(isDependencyAuditRelevant(['apps/desktop/src/App.tsx']), false);
  });

  it('keeps static catalogue checks synchronous and scopes live checks to catalogue inputs', () => {
    for (const path of [
      'packages/providers/src/generated/opencodeModels.ts',
      'apps/cli/assets/models-dev.json',
      'apps/desktop/src/lib/egress/generated/modelHostSuffixes.ts',
      'scripts/verify-models-dev-catalogue.mjs',
    ]) {
      assert.equal(isCatalogueRelevant([path]), true, path);
    }
    assert.equal(isCatalogueRelevant(['apps/desktop/src/App.tsx']), false);
  });
});

describe('Worker verification selection', () => {
  it('selects Workers, their shared dependencies and verification tooling', () => {
    assert.equal(isWorkerRelevant(['workers/catalogue-facts/src/index.ts']), true);
    assert.equal(isWorkerRelevant(['workers/oauth-broker/wrangler.toml']), true);
    assert.equal(isWorkerRelevant(['packages/shared/src/catalogueFacts.ts']), true);
    assert.equal(isWorkerRelevant(['packages/companion/src/index.ts']), true);
    assert.equal(isWorkerRelevant(['packages/ui/src/releaseStage.ts']), true);
    assert.equal(isWorkerRelevant(['scripts/verify-worker-contracts.mjs']), true);
    assert.equal(isWorkerRelevant(['scripts/verify-worker-dry-run.test.mjs']), true);
    assert.equal(isWorkerRelevant(['scripts/worker-contracts.mjs']), true);
    assert.equal(isWorkerRelevant(['pnpm-lock.yaml']), true);
    assert.equal(isWorkerRelevant(['packages/providers/src/index.ts']), false);
    assert.equal(isWorkerRelevant(['docs/progress_ledger.md']), false);
  });

  it('includes the root Worker verifier in an affected dry-run plan', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'miton-worker-selection-'));
    const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
    try {
      git('init', '-q');
      writeFileSync(join(repo, '.gitignore'), '.miton/cache/\n');
      writeFileSync(join(repo, 'pnpm-lock.yaml'), 'fixture\n');
      writeFileSync(join(repo, 'Cargo.lock'), 'fixture\n');
      mkdirSync(join(repo, 'workers/example/src'), { recursive: true });
      writeFileSync(join(repo, 'workers/example/src/index.ts'), 'before\n');
      git('add', '.');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'base');
      const base = git('rev-parse', 'HEAD').toString().trim();
      writeFileSync(join(repo, 'workers/example/src/index.ts'), 'after\n');
      git('add', '.');
      git(
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '-qm',
        'worker',
      );

      const sink = { write() {} };
      const result = await runGateSuite({
        root: repo,
        cargoDir: repo,
        affected: true,
        tsOnly: true,
        dry: true,
        base,
        stdout: sink,
        stderr: sink,
      });
      assert.equal(result.ok, true);
      assert.deepEqual(
        result.steps.find((step) => step.name === 'pnpm verify:workers'),
        { name: 'pnpm verify:workers', durationMs: 0, status: 'skipped' },
      );
      const status = JSON.parse(readFileSync(join(repo, GATE_STATUS_RELATIVE_PATH), 'utf8'));
      assert.equal(status.mode, 'affected');
      assert.equal(status.base, base);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe('gitleaks availability', () => {
  it(
    'fails a real run closed before any gate when Gitleaks is missing',
    { skip: process.platform === 'win32' },
    async () => {
      const repo = mkdtempSync(join(tmpdir(), 'miton-gitleaks-required-'));
      const bins = mkdtempSync(join(tmpdir(), 'miton-gitleaks-required-bin-'));
      const savedPath = process.env.PATH;
      try {
        execFileSync('git', ['init', '-q'], { cwd: repo });
        writeFileSync(join(repo, 'pnpm-lock.yaml'), 'fixture\n');
        writeFileSync(join(repo, 'Cargo.lock'), 'fixture\n');
        const gitPath = execFileSync('sh', ['-c', 'command -v git'], {
          encoding: 'utf8',
        }).trim();
        symlinkSync(gitPath, join(bins, 'git'));
        writeFileSync(join(bins, 'pnpm'), '#!/bin/sh\ntouch pnpm-called\n');
        chmodSync(join(bins, 'pnpm'), 0o755);
        process.env.PATH = bins;
        let output = '';
        const sink = {
          write(chunk) {
            output += chunk;
          },
        };

        const result = await runGateSuite({
          root: repo,
          cargoDir: repo,
          tsOnly: true,
          base: 'HEAD',
          stdout: sink,
          stderr: sink,
        });
        assert.equal(result.ok, false);
        assert.equal(result.exitCode, 2);
        assert.match(output, /gitleaks is required/i);
        assert.equal(existsSync(join(repo, 'pnpm-called')), false);
        assert.equal(
          JSON.parse(readFileSync(join(repo, GATE_STATUS_RELATIVE_PATH), 'utf8')).status,
          'failed',
        );
      } finally {
        if (savedPath === undefined) delete process.env.PATH;
        else process.env.PATH = savedPath;
        rmSync(repo, { recursive: true, force: true });
        rmSync(bins, { recursive: true, force: true });
      }
    },
  );
});

// The pnpm and gitleaks stand-ins are POSIX sh scripts on a `:` PATH, and the gate runs gitleaks
// through execFile, which cannot launch a script on Windows. Linux CI runs this case.
describe('gate fail-fast', { skip: process.platform === 'win32' && 'POSIX sh tool stubs' }, () => {
  it('stops after cheap gates by default and gathers all diagnostics with --continue', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'miton-gate-fail-fast-'));
    const bins = mkdtempSync(join(tmpdir(), 'miton-gate-fail-fast-bin-'));
    const savedPath = process.env.PATH;
    const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
    const commandsPath = join(repo, '.miton/cache/pnpm-commands');
    try {
      git('init', '-q');
      writeFileSync(join(repo, '.gitignore'), '.miton/cache/\n');
      writeFileSync(join(repo, 'pnpm-lock.yaml'), 'fixture\n');
      writeFileSync(join(repo, 'Cargo.lock'), 'fixture\n');
      git('add', '.');
      git(
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '-qm',
        'initial',
      );
      writeFileSync(
        join(bins, 'pnpm'),
        [
          '#!/bin/sh',
          'mkdir -p .miton/cache',
          'printf "%s\\n" "$*" >> .miton/cache/pnpm-commands',
          'case "$*" in',
          '  *lint*) exit 1 ;;',
          'esac',
          'exit 0',
          '',
        ].join('\n'),
      );
      writeFileSync(join(bins, 'gitleaks'), '#!/bin/sh\nexit 0\n');
      chmodSync(join(bins, 'pnpm'), 0o755);
      chmodSync(join(bins, 'gitleaks'), 0o755);
      process.env.PATH = `${bins}:${savedPath ?? ''}`;
      const base = git('rev-parse', 'HEAD').toString().trim();
      const sink = { write() {} };

      const stopped = await runGateSuite({
        root: repo,
        cargoDir: repo,
        affected: true,
        tsOnly: true,
        base,
        stdout: sink,
        stderr: sink,
      });
      assert.equal(stopped.ok, false);
      assert.equal(
        stopped.steps.find((step) => step.name === 'pnpm typecheck (turbo)')?.status,
        'skipped',
      );
      const stoppedStatus = JSON.parse(readFileSync(join(repo, GATE_STATUS_RELATIVE_PATH), 'utf8'));
      assert.match(
        stoppedStatus.steps.find((step) => step.name === 'pnpm typecheck (turbo)')?.reason ?? '',
        /fail-fast/i,
      );
      assert.equal(
        stopped.steps.find((step) => step.name.startsWith('pnpm test ('))?.status,
        'skipped',
      );
      assert.equal(
        stopped.steps.find((step) => step.name === 'pnpm test:scripts (scripts/*.test.mjs)')
          ?.status,
        'skipped',
      );
      assert.equal(stopped.steps.find((step) => step.name === 'gitleaks detect')?.status, 'passed');
      assert.doesNotMatch(
        readFileSync(commandsPath, 'utf8'),
        /typecheck|test:workspace|test:scripts/,
      );

      writeFileSync(commandsPath, '');
      const continued = await runGateSuite({
        root: repo,
        cargoDir: repo,
        affected: true,
        tsOnly: true,
        continueOnFailure: true,
        base,
        stdout: sink,
        stderr: sink,
      });
      assert.equal(continued.ok, false);
      assert.equal(
        continued.steps.find((step) => step.name === 'pnpm typecheck (turbo)')?.status,
        'passed',
      );
      assert.equal(
        continued.steps.find((step) => step.name.startsWith('pnpm test ('))?.status,
        'passed',
      );
      assert.equal(
        continued.steps.find((step) => step.name === 'pnpm test:scripts (scripts/*.test.mjs)')
          ?.status,
        'passed',
      );
      assert.equal(
        continued.steps.find((step) => step.name === 'gitleaks detect')?.status,
        'passed',
      );
      assert.match(readFileSync(commandsPath, 'utf8'), /typecheck/);
      assert.match(readFileSync(commandsPath, 'utf8'), /test:scripts/);
    } finally {
      if (savedPath === undefined) delete process.env.PATH;
      else process.env.PATH = savedPath;
      rmSync(repo, { recursive: true, force: true });
      rmSync(bins, { recursive: true, force: true });
    }
  });
});

describe('turboAffectedFilter', () => {
  it('builds the dependents-of-changed filter', () => {
    assert.equal(turboAffectedFilter('origin/main'), '...[origin/main]');
    assert.equal(turboAffectedFilter('main'), '...[main]');
  });
});

describe('requiresFullTurbo', () => {
  it('forces full turbo for gate wiring and workspace manifests', () => {
    assert.equal(requiresFullTurbo(['scripts/gate-suite.mjs']), true);
    assert.equal(requiresFullTurbo(['scripts/gate-suite.test.mjs']), true);
    assert.equal(requiresFullTurbo(['scripts/audit-deps.mjs']), true);
    assert.equal(requiresFullTurbo(['scripts/check-rules.sh']), true);
    assert.equal(requiresFullTurbo(['.husky/pre-push']), true);
    assert.equal(requiresFullTurbo(['package.json']), true);
    assert.equal(requiresFullTurbo(['turbo.json']), true);
  });

  it('allows affected turbo for ordinary package sources and non-gate scripts', () => {
    assert.equal(requiresFullTurbo(['packages/shared/src/index.ts']), false);
    assert.equal(requiresFullTurbo(['apps/desktop/src/App.tsx']), false);
    assert.equal(requiresFullTurbo(['docs/progress_ledger.md']), false);
    assert.equal(requiresFullTurbo(['scripts/dependabot-config.test.mjs']), false);
    assert.equal(requiresFullTurbo(['scripts/signature-ui-phase-11.5-zoom-audit.mjs']), false);
  });
});

describe('resolvePlaywrightBrowsersPath', () => {
  it('replaces Cursor sandbox cache redirects with the persistent macOS cache', () => {
    const path = resolvePlaywrightBrowsersPath(
      {
        HOME: '/Users/example',
        PLAYWRIGHT_BROWSERS_PATH: '/var/folders/px/tmp/T/cursor-sandbox-cache/abc123/playwright',
      },
      { platform: 'darwin', home: '/Users/example' },
    );
    assert.equal(path, join('/Users/example', 'Library', 'Caches', 'ms-playwright'));
  });

  it('preserves an explicit non-sandbox PLAYWRIGHT_BROWSERS_PATH', () => {
    const path = resolvePlaywrightBrowsersPath(
      {
        HOME: '/Users/example',
        PLAYWRIGHT_BROWSERS_PATH: '/custom/browsers',
      },
      { platform: 'darwin', home: '/Users/example' },
    );
    assert.equal(path, '/custom/browsers');
  });
});

describe('browsersAvailable', () => {
  /** Resolve against a throwaway HOME so the persistent-cache branch is used. */
  const withFakeHome = (/** @type {(home: string) => void} */ setup) => {
    const home = mkdtempSync(join(tmpdir(), 'miton-pw-home-'));
    try {
      setup(home);
      return browsersAvailable({}, { platform: 'linux', home });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  };

  it('is false when the browsers directory does not exist', () => {
    assert.equal(
      withFakeHome(() => {}),
      false,
    );
  });

  it('is false for a cache directory holding no chromium- build', () => {
    assert.equal(
      withFakeHome((home) => {
        mkdirSync(join(home, '.cache', 'ms-playwright', 'firefox-1490'), { recursive: true });
      }),
      false,
    );
  });

  it('is true once a chromium- build is present', () => {
    assert.equal(
      withFakeHome((home) => {
        mkdirSync(join(home, '.cache', 'ms-playwright', 'chromium-1187'), { recursive: true });
      }),
      true,
    );
  });
});

describe('resolvePlaywrightHostPlatformOverride', () => {
  it('forces mac15-arm64 on darwin 25 arm64 when unset', () => {
    const host = resolvePlaywrightHostPlatformOverride(
      {},
      { platform: 'darwin', arch: 'arm64', darwinRelease: '25.5.0' },
    );
    assert.equal(host, 'mac15-arm64');
  });

  it('preserves an explicit override', () => {
    const host = resolvePlaywrightHostPlatformOverride(
      { PLAYWRIGHT_HOST_PLATFORM_OVERRIDE: 'mac14-arm64' },
      { platform: 'darwin', arch: 'arm64', darwinRelease: '25.5.0' },
    );
    assert.equal(host, 'mac14-arm64');
  });

  it('stays unset on older darwin or non-arm hosts', () => {
    assert.equal(
      resolvePlaywrightHostPlatformOverride(
        {},
        { platform: 'darwin', arch: 'arm64', darwinRelease: '24.0.0' },
      ),
      undefined,
    );
    assert.equal(
      resolvePlaywrightHostPlatformOverride(
        {},
        { platform: 'darwin', arch: 'x64', darwinRelease: '25.5.0' },
      ),
      undefined,
    );
  });
});

describe('resolveCargoTargetDir', () => {
  it('falls back to persistent cache when unset', () => {
    const target = resolveCargoTargetDir({}, { home: '/Users/test' });
    assert.equal(target, join('/Users/test', '.cache', 'miton-target'));
  });

  it('escapes cursor-sandbox-cache redirects', () => {
    const target = resolveCargoTargetDir(
      { CARGO_TARGET_DIR: '/var/folders/px/T/cursor-sandbox-cache/abc/cargo-target' },
      { home: '/Users/test' },
    );
    assert.equal(target, join('/Users/test', '.cache', 'miton-target'));
  });

  it('preserves an explicit user CARGO_TARGET_DIR', () => {
    const target = resolveCargoTargetDir(
      { CARGO_TARGET_DIR: '/custom/target' },
      { home: '/Users/test' },
    );
    assert.equal(target, '/custom/target');
  });
});

describe('resolvePrePushPort', () => {
  it('respects a valid explicit port', async () => {
    assert.equal(await resolvePrePushPort({ MITON_PRE_PUSH_PORT: '1449' }), 1449);
  });

  it('selects a released ephemeral loopback port when unset', async () => {
    const port = await resolvePrePushPort({});
    assert.ok(Number.isInteger(port) && port >= 1 && port <= 65_535);

    const server = createServer();
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it('rejects an invalid explicit port', async () => {
    await assert.rejects(resolvePrePushPort({ MITON_PRE_PUSH_PORT: '70000' }), /integer from 1/);
  });
});

describe('gate status snapshot', () => {
  it('builds a versioned snapshot with step transitions', () => {
    const snapshot = buildGateStatusSnapshot({
      status: 'running',
      mode: 'affected',
      base: 'origin/main',
      startedAt: '2026-07-21T00:00:00.000Z',
      branch: 'feature/gates',
      headSha: 'abc123',
      steps: [
        { name: 'pnpm lint (biome)', status: 'passed', durationMs: 1200 },
        { name: 'pnpm typecheck (turbo)', status: 'running' },
      ],
    });
    assert.equal(snapshot.version, 1);
    assert.equal(snapshot.status, 'running');
    assert.equal(snapshot.mode, 'affected');
    assert.equal(snapshot.steps.length, 2);
    assert.equal(snapshot.steps[1]?.status, 'running');
  });

  it('writes atomically under .miton/cache/', () => {
    const dir = mkdtempSync(join(tmpdir(), 'miton-gate-status-'));
    try {
      const snapshot = buildGateStatusSnapshot({
        status: 'passed',
        mode: 'default',
        base: 'origin/main',
        startedAt: '2026-07-21T00:00:00.000Z',
        finishedAt: '2026-07-21T00:01:00.000Z',
        totalMs: 60_000,
        steps: [{ name: 'pnpm lint (biome)', status: 'passed', durationMs: 1000 }],
      });
      const sink = { write() {} };
      const ok = writeGateStatusFile(dir, snapshot, sink);
      assert.equal(ok, true);
      const abs = gateStatusAbsolutePath(dir);
      assert.ok(abs.endsWith(join('.miton', 'cache', 'gate-status.json')));
      const raw = JSON.parse(readFileSync(abs, 'utf8'));
      assert.equal(raw.version, 1);
      assert.equal(raw.status, 'passed');
      assert.equal(raw.steps[0].name, 'pnpm lint (biome)');
      assert.equal(GATE_STATUS_RELATIVE_PATH, '.miton/cache/gate-status.json');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('withoutGitRepoEnv', () => {
  it('drops hook-exported repo variables and keeps everything else', () => {
    const env = withoutGitRepoEnv({
      GIT_DIR: '/repo/.git/worktrees/wt',
      GIT_INDEX_FILE: '/repo/.git/worktrees/wt/index',
      GIT_WORK_TREE: '/wt',
      GIT_AUTHOR_NAME: 'Kept',
      PATH: '/usr/bin',
    });
    assert.equal(env.GIT_DIR, undefined);
    assert.equal(env.GIT_INDEX_FILE, undefined);
    assert.equal(env.GIT_WORK_TREE, undefined);
    assert.equal(env.GIT_AUTHOR_NAME, 'Kept');
    assert.equal(env.PATH, '/usr/bin');
  });
});
