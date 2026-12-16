#!/usr/bin/env node
// Scoped spelling gate for documentation tooling and its checked-in policy.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isDirectRun, loadDocumentationPolicy } from './lib/docs-markdown.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function documentationSpellingFiles(policy) {
  const files = policy.spellingScope;
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('Documentation spelling scope must be a non-empty array');
  }
  const seen = new Set();
  for (const path of files) {
    if (typeof path !== 'string' || path.trim() === '')
      throw new Error('Invalid spelling scope path');
    if (seen.has(path)) throw new Error(`Duplicate documentation spelling scope path: ${path}`);
    if (!policy.exists(path)) throw new Error(`Missing documentation spelling scope path: ${path}`);
    seen.add(path);
  }
  return files;
}

function main() {
  try {
    const policy = loadDocumentationPolicy(ROOT);
    const files = documentationSpellingFiles({
      ...policy,
      exists: (path) => existsSync(join(ROOT, path)),
    });
    const command = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
    const result = spawnSync(
      command,
      [
        'exec',
        'cspell',
        '--config',
        'cspell.json',
        '--no-progress',
        '--no-show-suggestions',
        ...files,
      ],
      // Node refuses to spawn .cmd shims without a shell on Windows (EINVAL).
      { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' },
    );
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}

if (isDirectRun(process.argv[1], import.meta.url)) main();
