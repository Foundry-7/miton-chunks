import { describe, expect, it } from 'vitest';
import { generateAgentsMd } from './agentsMd';

const NOW = 1_752_682_400_000;

function input(overrides: Partial<Parameters<typeof generateAgentsMd>[0]> = {}) {
  return {
    projectRoot: '/tmp/acme',
    projectName: 'acme',
    files: ['src/main.ts', 'src/util.ts', 'test/main.test.ts', 'package.json'],
    now: NOW,
    ...overrides,
  };
}

describe('generateAgentsMd', () => {
  it('renders a node project with scripts and structure', () => {
    const md = generateAgentsMd(
      input({
        packageJson: JSON.stringify({
          name: 'acme',
          description: 'ACME toolkit',
          scripts: { test: 'vitest', build: 'tsc' },
        }),
      }),
    );
    expect(md).toContain('# acme');
    expect(md).toContain('Primary language: **Typescript**');
    expect(md).toContain('Project type: **Node**');
    expect(md).toContain('- `npm install`');
    expect(md).toContain('- `npm test`');
    expect(md).toContain('- `src/`');
    expect(md).toContain('_Generated 2025-07-16._');
  });

  it('detects a rust stack from Cargo.toml', () => {
    const md = generateAgentsMd(
      input({
        files: ['src/main.rs', 'Cargo.toml', 'README.md'],
        cargoToml: '[dependencies]\nserde = "1"\n',
      }),
    );
    expect(md).toContain('- `cargo test`');
    expect(md).toContain('- `cargo clippy --all-targets -- -D warnings`');
    expect(md).toContain('- `cargo build --release`');
    expect(md).toContain('Dependency sets: cargo (1)');
  });

  it('defaults a manifest-less project to node commands', () => {
    const md = generateAgentsMd(input({ files: ['notes.txt', 'data.csv'] }));
    expect(md).toContain('## Commands');
    expect(md).toContain('- `npm install`');
    expect(md).toContain('## Conventions');
  });

  it('references MITON.md when one exists', () => {
    const md = generateAgentsMd(input({ existingMitonMd: '# Notes' }));
    expect(md).toContain('`MITON.md` — Miton project notes, honoured alongside this file.');
  });

  it('is deterministic for the same input', () => {
    const base = input({ packageJson: JSON.stringify({ name: 'acme' }) });
    expect(generateAgentsMd(base)).toBe(generateAgentsMd(base));
  });

  it('handles an empty file list', () => {
    const md = generateAgentsMd(input({ files: [] }));
    expect(md).toContain('Primary language: **Typescript**');
    expect(md).toContain('## Conventions');
    expect(md).not.toContain('## Project structure');
  });
});
