/**
 * Directory-based Skill loading, split out of `loader.ts` so that bundled
 * skill sets (e.g. `matchmakerBundle.ts`) can build registry entries without
 * importing the loader that registers them — the two would otherwise form an
 * import cycle. `loader.ts` re-exports both symbols, so callers keep their
 * existing import paths.
 */

import type { SkillRegistry } from './registry';
import type { SkillResources } from './shared-types';

/** One file inside a virtual Skill directory. */
export interface VirtualDirEntry {
  /** Relative path within the directory (e.g. "SKILL.md", "scripts/run.sh"). */
  path: string;
  /** File content (empty for directories). */
  content: string;
}

/**
 * Load a directory-based Skill into the given registry.
 *
 * Each directory must contain a `SKILL.md` with frontmatter. Optional
 * subdirectories (`scripts/`, `references/`, `assets/`) are mapped into
 * `Skill.resources`.
 *
 * The slash command defaults to the directory name when frontmatter does
 * not supply one (ADR-0082 §1: invocation is `/<name>`, where the directory
 * name is the canonical source when present).
 */
export function loadSkillDirectory(
  registry: SkillRegistry,
  directoryName: string,
  entries: VirtualDirEntry[],
): void {
  const skillMd = entries.find((e) => e.path === 'SKILL.md');
  if (!skillMd) {
    throw new Error(`Directory "${directoryName}" is missing SKILL.md`);
  }

  const scripts = entries
    .filter((e) => e.path.startsWith('scripts/') && e.content)
    .map((e) => e.path);
  const references = entries
    .filter((e) => e.path.startsWith('references/') && e.content)
    .map((e) => e.path);
  const assets = entries
    .filter((e) => e.path.startsWith('assets/') && e.content)
    .map((e) => e.path);

  const resources: SkillResources | undefined =
    scripts.length > 0 || references.length > 0 || assets.length > 0
      ? {
          scripts: scripts.length > 0 ? scripts : undefined,
          references: references.length > 0 ? references : undefined,
          assets: assets.length > 0 ? assets : undefined,
        }
      : undefined;

  registry.loadFromDirectory(directoryName, skillMd.content, resources);
}
