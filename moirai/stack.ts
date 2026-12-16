/**
 * Stack helpers shared by Genesis and the AGENTS.md generator.
 *
 * `StackKind` is resolved from manifests / primary language, and each stack
 * carries the canonical command set (test, lint, build). Single source of
 * truth for stack facts so every generated document agrees with the others.
 */

import type { ProjectIntel } from './types';

export type StackKind = 'rust' | 'node' | 'python' | 'go' | 'generic';

export interface StackFacts {
  kind: StackKind;
  commands: string[];
}

/** Resolve a stack kind from manifests and project intel, in precedence order. */
export function resolveStackKind(
  manifests: {
    cargoToml?: string | null;
    pyprojectToml?: string | null;
    packageJson?: string | null;
  },
  intel: ProjectIntel,
): StackKind {
  if (manifests.cargoToml?.trim() || intel.primaryLanguage === 'rust') return 'rust';
  if (manifests.pyprojectToml?.trim() || intel.primaryLanguage === 'python') return 'python';
  if (intel.primaryLanguage === 'go') return 'go';
  if (
    manifests.packageJson?.trim() ||
    intel.primaryLanguage === 'typescript' ||
    intel.primaryLanguage === 'javascript'
  ) {
    return 'node';
  }
  return 'generic';
}

/** Canonical test / lint / build commands for a stack. */
export function stackCommands(stack: StackKind): string[] {
  switch (stack) {
    case 'rust':
      return ['cargo test', 'cargo clippy --all-targets -- -D warnings', 'cargo build --release'];
    case 'python':
      return ['pip install -e ".[dev]"', 'pytest', 'python -m build'];
    case 'go':
      return ['go test ./...', 'go build -o dist/ ./...'];
    case 'node':
      return ['npm install', 'npm test', 'npm run build'];
    default:
      return ['# add your project test command'];
  }
}

/** Full stack facts for a project: kind plus its command set. */
export function stackFacts(
  manifests: {
    cargoToml?: string | null;
    pyprojectToml?: string | null;
    packageJson?: string | null;
  },
  intel: ProjectIntel,
): StackFacts {
  const kind = resolveStackKind(manifests, intel);
  return { kind, commands: stackCommands(kind) };
}
