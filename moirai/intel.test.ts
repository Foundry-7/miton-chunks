import { describe, it, expect } from 'vitest';
import { projectIntel } from './intel';

describe('projectIntel', () => {
  it('should determine primary language based on file extensions', () => {
    const res = projectIntel({
      files: ['main.rs', 'lib.rs', 'config.json'],
    });
    expect(res.primaryLanguage).toBe('rust');

    const resPy = projectIntel({
      files: ['main.py', 'utils.py', 'data.csv'],
    });
    expect(resPy.primaryLanguage).toBe('python');
  });

  it('should parse npm dependencies from package.json', () => {
    const packageJson = JSON.stringify({
      dependencies: { react: '^18.0.0' },
      devDependencies: { jest: '^29.0.0' },
    });
    const res = projectIntel({
      files: [],
      packageJson,
    });
    expect(res.primaryLanguage).toBe('typescript');
    expect(res.projectType).toBe('node');
    expect(res.dependencyGraph['npm']).toContain('react');
    expect(res.dependencyGraph['npm']).toContain('jest');
  });

  it('should parse cargo dependencies from cargo.toml', () => {
    const cargoToml = `
[package]
name = "miton-test"

[dependencies]
serde = "1.0"
tokio = { version = "1.0", features = ["full"] }

[dev-dependencies]
cargo-check = "0.1"
`;
    const res = projectIntel({
      files: [],
      cargoToml,
    });
    expect(res.primaryLanguage).toBe('rust');
    expect(res.projectType).toBe('rust');
    expect(res.dependencyGraph['cargo']).toContain('serde');
    expect(res.dependencyGraph['cargo']).toContain('tokio');
    expect(res.dependencyGraph['cargo']).toContain('cargo-check');
  });
});
