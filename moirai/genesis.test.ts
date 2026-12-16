import { describe, it, expect } from 'vitest';
import { generateGenesisScaffold } from './genesis';

const NOW = Date.UTC(2026, 6, 23, 3, 0, 0);

function input(over: Record<string, unknown> = {}) {
  return {
    projectRoot: '/tmp/my-app',
    projectName: 'my-app',
    files: ['src/index.ts', 'package.json'],
    packageJson: JSON.stringify({ name: 'my-app', scripts: { test: 'vitest run' } }),
    now: NOW,
    ...over,
  };
}

describe('generateGenesisScaffold', () => {
  it('returns MITON.md, rules, README, and CI with skipIfExists', () => {
    const scaffold = generateGenesisScaffold(input());
    const paths = scaffold.files.map((f) => f.relativePath);
    expect(paths).toEqual([
      'MITON.md',
      '.miton/rules/coding-standards.md',
      'README.md',
      '.github/workflows/ci.yml',
    ]);
    expect(scaffold.files.every((f) => f.skipIfExists)).toBe(true);
  });

  it('is stack-aware for Rust projects', () => {
    const scaffold = generateGenesisScaffold(
      input({
        files: ['src/main.rs', 'Cargo.toml'],
        packageJson: null,
        cargoToml: '[package]\nname = "cli"\n',
      }),
    );
    const ci = scaffold.files.find((f) => f.relativePath === '.github/workflows/ci.yml');
    expect(ci?.contents).toContain('cargo test');
    expect(ci?.contents).toContain('cargo clippy');
    const miton = scaffold.files.find((f) => f.relativePath === 'MITON.md');
    expect(miton?.contents).toContain('Rust');
  });

  it('is stack-aware for Python projects', () => {
    const scaffold = generateGenesisScaffold(
      input({
        files: ['pyproject.toml', 'src/app.py'],
        packageJson: null,
        pyprojectToml: '[project]\nname="api"\n',
      }),
    );
    const ci = scaffold.files.find((f) => f.relativePath === '.github/workflows/ci.yml');
    expect(ci?.contents).toContain('pytest');
  });

  it('mentions AGENTS.md when present', () => {
    const scaffold = generateGenesisScaffold(
      input({ existingAgentsMd: '# AGENTS\n## Lifecycle\n' }),
    );
    const miton = scaffold.files.find((f) => f.relativePath === 'MITON.md');
    expect(miton?.contents).toContain('AGENTS.md');
  });
});
