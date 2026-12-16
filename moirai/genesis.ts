/**
 * Genesis scaffold generator (Phase 5.33.1 / ADR-0217).
 *
 * Stack-aware MITON.md, `.miton/rules/`, README, and CI workflow stubs.
 * Pure — no I/O. Every file is `skipIfExists` so boot never clobbers user content.
 */

import type { GenesisInput, GenesisScaffold, GenesisFile, ProjectIntel } from './types';
import { projectIntel } from './intel';
import { resolveStackKind, stackCommands, type StackKind } from './stack';

/**
 * Build a Genesis scaffold from project manifests and the indexed file list.
 */
export function generateGenesisScaffold(input: GenesisInput): GenesisScaffold {
  const intel = projectIntel({
    files: input.files,
    packageJson: input.packageJson ?? null,
    cargoToml: input.cargoToml ?? null,
  });

  const stack = resolveStackKind(
    {
      cargoToml: input.cargoToml,
      pyprojectToml: input.pyprojectToml,
      packageJson: input.packageJson,
    },
    intel,
  );
  const files: GenesisFile[] = [
    {
      relativePath: 'MITON.md',
      contents: renderMitonMd(input, intel, stack),
      skipIfExists: true,
    },
    {
      relativePath: '.miton/rules/coding-standards.md',
      contents: renderCodingStandards(intel, stack),
      skipIfExists: true,
    },
    {
      relativePath: 'README.md',
      contents: renderReadme(input, intel, stack),
      skipIfExists: true,
    },
    {
      relativePath: '.github/workflows/ci.yml',
      contents: renderCiWorkflow(stack),
      skipIfExists: true,
    },
  ];

  return { files };
}

function renderMitonMd(input: GenesisInput, intel: ProjectIntel, stack: StackKind): string {
  const commands = stackCommands(stack);
  const lines: string[] = [
    `# ${input.projectName}`,
    '',
    'Project instructions for Miton agents. Edit freely — Genesis only seeds missing files.',
    '',
    '## Stack',
    '',
    `- Primary language: **${titleCase(intel.primaryLanguage)}**`,
    `- Project type: **${titleCase(intel.projectType)}**`,
    `- Indexed files: ${input.files.length}`,
    '',
    '## Commands',
    '',
  ];
  for (const cmd of commands) lines.push(`- \`${cmd}\``);
  lines.push('');
  lines.push('## Conventions');
  lines.push('');
  lines.push('- AU English in user-facing copy and commit messages.');
  lines.push('- No `any` — use `unknown` and narrow.');
  lines.push('- Tests colocated with the code they exercise.');
  lines.push('');
  if (input.existingAgentsMd?.trim()) {
    lines.push('## Agent contract');
    lines.push('');
    lines.push('This project also ships `AGENTS.md` — honour it alongside these notes.');
    lines.push('');
  }
  return join(lines);
}

function renderCodingStandards(intel: ProjectIntel, stack: StackKind): string {
  const lines: string[] = [
    '# Coding standards',
    '',
    `Stack-aware defaults for a **${titleCase(intel.primaryLanguage)}** project.`,
    '',
    '## Style',
    '',
    '- Match surrounding code — naming, imports, and test layout.',
    '- Prefer small, focused diffs over drive-by refactors.',
    '- Comments explain non-obvious business logic only.',
    '',
    '## Verification',
    '',
  ];
  for (const cmd of stackCommands(stack)) {
    lines.push(`- Run \`${cmd}\` before declaring work done.`);
  }
  lines.push('');
  lines.push('## Safety');
  lines.push('');
  lines.push('- No secrets in source — use the project vault / env files.');
  lines.push('- Honour Styx interactive approval for release builds.');
  lines.push('');
  return join(lines);
}

function renderReadme(input: GenesisInput, intel: ProjectIntel, stack: StackKind): string {
  const commands = stackCommands(stack);
  const lines: string[] = [
    `# ${input.projectName}`,
    '',
    `${titleCase(intel.projectType)} project scaffolded by Miton Genesis.`,
    '',
    '## Getting started',
    '',
  ];
  if (commands.length > 0) {
    lines.push('```bash');
    for (const cmd of commands.slice(0, 3)) lines.push(cmd);
    lines.push('```');
    lines.push('');
  }
  lines.push('## Project intelligence');
  lines.push('');
  lines.push('- `MITON.md` — agent instructions');
  lines.push('- `.miton/rules/` — coding conventions');
  lines.push('- `.miton/blueprint.md` — architecture (Codex)');
  lines.push('');
  return join(lines);
}

function renderCiWorkflow(stack: StackKind): string {
  const job = ciJob(stack);
  return `name: CI

on:
  push:
    branches: [main, master]
  pull_request:

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
${job}
`;
}

function ciJob(stack: StackKind): string {
  switch (stack) {
    case 'rust':
      return `      - uses: dtolnay/rust-toolchain@stable
      - name: Test
        run: cargo test
      - name: Clippy
        run: cargo clippy --all-targets -- -D warnings
`;
    case 'python':
      return `      - uses: actions/setup-python@v5
        with:
          python-version: '3.12'
      - name: Install
        run: pip install -e ".[dev]" || pip install pytest
      - name: Test
        run: pytest
`;
    case 'go':
      return `      - uses: actions/setup-go@v5
        with:
          go-version: '1.22'
      - name: Test
        run: go test ./...
`;
    case 'node':
      return `      - uses: actions/setup-node@v4
        with:
          node-version: '22'
      - name: Install
        run: npm ci || npm install
      - name: Test
        run: npm test --if-present
      - name: Build
        run: npm run build --if-present
`;
    default:
      return `      - name: Smoke
        run: echo "Add stack-specific CI steps for ${stack}"
`;
  }
}

function titleCase(s: string): string {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function join(lines: string[]): string {
  return `${lines.join('\n').trimEnd()}\n`;
}
