/**
 * Pre-bundled Matchmaker skill directory (ADR-0162 / Phase 5.28.6).
 *
 * One agentskills.io-shaped skill per supported local model family.
 * Loaded at startup via `loadMatchmakerBundles`; pinned — never auto-updated.
 */

import type { SkillRegistry } from './registry';
import { loadSkillDirectory, type VirtualDirEntry } from './skillDirectory';

type MatchmakerSkillSpec = {
  readonly directoryName: string;
  readonly description: string;
  readonly family: string;
  readonly adapter: 'ollama' | 'vllm' | 'llamacpp';
  readonly exampleModel: string;
};

const MATCHMAKER_SKILLS: readonly MatchmakerSkillSpec[] = [
  {
    directoryName: 'ollama-llama',
    description: 'Install a local runtime and pull a example model for local chat in Miton',
    family: 'example',
    adapter: 'ollama',
    exampleModel: 'llama3.1:8b',
  },
  {
    directoryName: 'ollama-qwen',
    description: 'Install a local runtime and pull a example coder model for local agent work',
    family: 'example',
    adapter: 'ollama',
    exampleModel: 'qwen2.5-coder:7b',
  },
  {
    directoryName: 'ollama-example/model-4',
    description: 'Install a local runtime and pull Example Coder for local code tasks',
    family: 'Example Coder',
    adapter: 'ollama',
    exampleModel: 'example/model-5:16b',
  },
  {
    directoryName: 'ollama-phi',
    description: 'Install a local runtime and pull a compact Phi model for low-RAM devices',
    family: 'Phi',
    adapter: 'ollama',
    exampleModel: 'phi3:mini',
  },
  {
    directoryName: 'ollama-mistral',
    description: 'Install a local runtime and pull a example model for balanced local use',
    family: 'example',
    adapter: 'ollama',
    exampleModel: 'mistral:7b',
  },
  {
    directoryName: 'ollama-gemma',
    description: 'Install a local runtime and pull a Gemma model for lightweight local chat',
    family: 'Gemma',
    adapter: 'ollama',
    exampleModel: 'gemma2:9b',
  },
  {
    directoryName: 'vllm-llama',
    description: 'Set up vLLM with a example checkpoint and wire it to Miton',
    family: 'example',
    adapter: 'vllm',
    exampleModel: 'meta-llama/Meta-example/model-6',
  },
  {
    directoryName: 'llamacpp-llama',
    description: 'Run llama.cpp (example/model-7) locally and connect Miton to it',
    family: 'example',
    adapter: 'llamacpp',
    exampleModel: 'bartowski/Meta-example/model-8',
  },
];

function skillMarkdown(spec: MatchmakerSkillSpec): string {
  const installStep =
    spec.adapter === 'ollama'
      ? [
          '1. **Install a local runtime** — download from https://ollama.com/download and start the daemon.',
          `2. **Pull a model** — run \`ollama pull ${spec.exampleModel}\` (or pick another ${spec.family} tag).`,
          '3. **Verify** — `ollama list` should show the model.',
        ]
      : spec.adapter === 'vllm'
        ? [
            '1. **Install vLLM** — follow the upstream docs for your GPU/CPU setup.',
            `2. **Load a checkpoint** — serve \`${spec.exampleModel}\` on port 8000.`,
            '3. **Verify** — `curl http://localhost:8000/v1/models` should list the model.',
          ]
        : [
            '1. **Install llama.cpp** — build it or use a prebuilt `example/model-7` release.',
            `2. **Serve the model** — run \`example/model-7 -hf ${spec.exampleModel} --port 8080\`; the weights download on first run.`,
            '3. **Verify** — `curl http://localhost:8080/v1/models` should list the model.',
          ];

  return [
    '---',
    `name: ${spec.directoryName}`,
    `description: ${spec.description}`,
    // Tag the adapter this skill actually sets up — a vLLM or OpenCode skill
    // tagged `ollama` is wrong and makes tag search useless.
    `tags: [matchmaker, local, ${spec.adapter}]`,
    'max_turns: 12',
    '---',
    '',
    `You are guiding the user through **Matchmaker setup** for a **${spec.family}** model via **${spec.adapter}**.`,
    '',
    '## Steps',
    '',
    ...installStep,
    '4. **Wire to Miton** — open Settings → Models & providers → Matchmaker, refresh models, and confirm the model appears.',
    '5. **Test in chat** — pin the model from the Roster bar and send a short prompt.',
    '',
    'Stay honest: if a step fails, surface the error and suggest the smallest fix. Never claim a pull succeeded without adapter confirmation.',
  ].join('\n');
}

function entriesFor(spec: MatchmakerSkillSpec): VirtualDirEntry[] {
  return [{ path: 'SKILL.md', content: skillMarkdown(spec) }];
}

/** Register all pre-bundled Matchmaker skills. Idempotent per directory name. */
export function loadMatchmakerBundles(registry: SkillRegistry): void {
  for (const spec of MATCHMAKER_SKILLS) {
    if (registry.has(spec.directoryName)) continue;
    loadSkillDirectory(registry, spec.directoryName, entriesFor(spec));
  }
}

export { MATCHMAKER_SKILLS };
