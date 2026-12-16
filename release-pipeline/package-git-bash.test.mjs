import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import {
  CORE_TOOLS,
  gitRootCandidates,
  isWindowsAppsStubPath,
  pickGitRoot,
  planGitBashStage,
  stageGitBash,
} from './package-git-bash.mjs';

describe('gitRootCandidates', () => {
  test('prefers Program Files, then (x86), then LocalAppData', () => {
    const candidates = gitRootCandidates({
      ProgramFiles: 'C:\\Program Files',
      'ProgramFiles(x86)': 'C:\\Program Files (x86)',
      LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local',
    });
    assert.equal(candidates.length, 3);
    assert.match(candidates[0], /Program Files\\Git$/);
    assert.match(candidates[1], /Program Files \(x86\)\\Git$/);
    assert.match(candidates[2], /Programs\\Git$/);
  });

  test('skips unset environment variables', () => {
    assert.deepEqual(gitRootCandidates({}), []);
  });
});

describe('pickGitRoot', () => {
  test('returns the first candidate that actually has bash.exe', () => {
    const picked = pickGitRoot(['C:\\a\\Git', 'C:\\b\\Git'], (path) =>
      path.startsWith('C:\\b\\Git'),
    );
    assert.equal(picked, 'C:\\b\\Git');
  });

  test('returns null when no candidate has bash.exe', () => {
    assert.equal(
      pickGitRoot(['C:\\a\\Git'], () => false),
      null,
    );
  });
});

describe('isWindowsAppsStubPath', () => {
  test('flags the WSL stub and spares real Git installs', () => {
    assert.equal(
      isWindowsAppsStubPath('C:\\Users\\dev\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe'),
      true,
    );
    assert.equal(isWindowsAppsStubPath('C:\\Program Files\\Git\\bin\\bash.exe'), false);
  });
});

describe('planGitBashStage', () => {
  test('reports present tools, missing tools and MSYS DLLs from a fixture tree', () => {
    const root = mkdtempSync(join(tmpdir(), 'miton-gitbash-plan-'));
    try {
      const usrBin = join(root, 'usr', 'bin');
      mkdirSync(usrBin, { recursive: true });
      mkdirSync(join(root, 'etc'), { recursive: true });
      for (const name of ['bash.exe', 'ls.exe', 'sh.exe', 'locale.exe', 'msys-2.0.dll']) {
        writeFileSync(join(usrBin, name), '');
      }
      writeFileSync(join(root, 'etc', 'profile'), '');
      const plan = planGitBashStage(root);
      assert.equal(plan.bashPresent, true);
      assert.ok(plan.present.includes('usr/bin/bash.exe'));
      assert.ok(plan.present.includes('usr/bin/sh.exe'));
      assert.ok(plan.present.includes('usr/bin/locale.exe'));
      assert.ok(plan.missing.includes('grep'));
      assert.deepEqual(plan.dlls, ['msys-2.0.dll']);
      assert.equal(plan.etcPresent, true);
      assert.ok(CORE_TOOLS.includes('grep'));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('stageGitBash dry run', () => {
  test('reports the plan without writing the destination', () => {
    const root = mkdtempSync(join(tmpdir(), 'miton-gitbash-stage-'));
    try {
      const usrBin = join(root, 'usr', 'bin');
      mkdirSync(usrBin, { recursive: true });
      writeFileSync(join(usrBin, 'bash.exe'), '');
      writeFileSync(join(usrBin, 'msys-2.0.dll'), '');
      const dest = join(root, 'dest');
      const result = stageGitBash({ sourceRoot: root, dest, dryRun: true, log: () => {} });
      assert.equal(result.staged, false);
      assert.equal(result.plan.bashPresent, true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('fails closed when the source has no bash.exe', () => {
    const root = mkdtempSync(join(tmpdir(), 'miton-gitbash-empty-'));
    try {
      assert.throws(
        () => stageGitBash({ sourceRoot: root, dryRun: true, log: () => {} }),
        /no usr\/bin\/bash\.exe/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
