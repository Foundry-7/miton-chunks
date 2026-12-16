/**
 * Skill registry — stores loaded Skills and provides lookup by name or
 * slash command.
 *
 * Phase 10.11.2: extends PluginRegistry<Skill> for the shared
 * register/unregister/get/has/list/enable/disable/isEnabled/size
 * API surface (ADR-0087).
 */

import type { Skill, SkillMeta, RegistrySource } from './shared-types';
import { PluginRegistry } from './pluginRegistry';
import { parseFrontmatter } from './frontmatter';

/**
 * Rewrite legacy `$skill-name` references in a skill body to `/skill-name`.
 * Used during migration (ADR-0082 §1) when a user skill still carries the
 * pre-spec `slash_command` frontmatter field.
 *
 * Matches `$<identifier>` where `<identifier>` starts with a lowercase
 * letter and continues with word chars (`[a-z][a-zA-Z0-9_-]*`). This
 * excludes shell-style variables like `$PATH` and `$HOME` (uppercase start)
 * and is consistent with the kebab-case skill naming convention used
 * throughout Miton.
 */
function rewriteLegacyInvocation(body: string): string {
  return body.replace(/\$([a-z][a-zA-Z0-9_-]*)/g, '/$1');
}

export class SkillRegistry extends PluginRegistry<Skill> {
  private readonly slashIndex = new Map<string, string>();

  constructor() {
    super((skill) => skill.meta.name);
  }

  /** Register a Skill. Overwrites any existing Skill with the same name. */
  register(skill: Skill, opts?: { source?: RegistrySource; pluginId?: string }): void {
    super.register(skill, opts);
    if (skill.meta.slashCommand) {
      this.slashIndex.set(skill.meta.slashCommand, skill.meta.name);
    }
  }

  /** Unregister a Skill by name. */
  unregister(name: string): void {
    const skill = this.getItem(name);
    if (skill?.meta.slashCommand) {
      this.slashIndex.delete(skill.meta.slashCommand);
    }
    super.unregister(name);
  }

  /** Look up a Skill by slash command (without the leading /). */
  getBySlashCommand(command: string): Skill | undefined {
    const name = this.slashIndex.get(command);
    return name ? this.items.get(name) : undefined;
  }

  /** Check if a slash command is registered. */
  hasSlashCommand(command: string): boolean {
    return this.slashIndex.has(command);
  }

  /** List all registered slash commands with their descriptions. */
  listSlashCommands(): Array<{ command: string; description: string }> {
    return [...this.slashIndex.entries()].map(([cmd, name]) => ({
      command: cmd,
      description: this.items.get(name)?.meta.description ?? '',
    }));
  }

  /** Load a Skill from raw markdown content (with frontmatter). */
  loadFromMarkdown(
    content: string,
    overrides?: Partial<SkillMeta>,
    registerOpts?: { source?: RegistrySource; pluginId?: string },
  ): Skill {
    const { meta, body, legacyFields } = parseFrontmatter(content);
    if (!meta.name && !overrides?.name) {
      throw new Error("Skill is missing required 'name' field in frontmatter.");
    }
    if (!meta.description && !overrides?.description) {
      throw new Error(
        `Skill "${meta.name ?? overrides?.name}" is missing required 'description' field.`,
      );
    }

    // ADR-0082 §1 — when legacy fields are detected, emit a one-line
    // migration log and auto-rewrite `$skill-name` references in the body
    // to the new `/skill-name` form. The slash command itself now defaults
    // to the skill's `name`.
    let migratedBody = body;
    if (legacyFields.length > 0) {
      const skillName = meta.name ?? overrides?.name ?? '<unknown>';
      console.warn(
        `[skills] Migrating skill "${skillName}" — legacy frontmatter fields ` +
          `[${legacyFields.join(', ')}] ignored; invocation now defaults to /${skillName}.`,
      );
      migratedBody = rewriteLegacyInvocation(body);
    }

    // Phase 14.1.1: when no explicit slash command is supplied, default to
    // the skill's `name` so users can invoke via `/<name>` directly. The
    // directory loader continues to override this when the directory name
    // differs from the frontmatter name.
    const derivedSlashCommand = meta.slashCommand ?? overrides?.slashCommand;
    const fallbackSlashCommand = derivedSlashCommand ?? meta.name ?? overrides?.name;

    const merged: SkillMeta = {
      ...meta,
      ...overrides,
      name: meta.name ?? overrides?.name ?? '',
      description: meta.description ?? overrides?.description ?? '',
      slashCommand: fallbackSlashCommand,
    } as SkillMeta;

    const skill: Skill = {
      meta: merged,
      body: migratedBody,
    };
    this.register(skill, registerOpts);
    return skill;
  }

  /**
   * Load a directory-based Skill.
   *
   * Directory Skills live in a folder named after the slash command
   * (e.g. `skills/code-review/`) containing a `SKILL.md` with the
   * frontmatter and body, plus optional assets.
   *
   * The slash command defaults to the directory name if not explicit
   * in frontmatter.
   */
  loadFromDirectory(
    directoryName: string,
    skillMdContent: string,
    resources?: Skill['resources'],
  ): Skill {
    const slashCommand = directoryName.replace(/^[/$]/, '');
    const skill = this.loadFromMarkdown(skillMdContent, {
      name: directoryName,
      slashCommand,
    });
    if (resources) {
      skill.resources = resources;
    }
    return skill;
  }

  /**
   * List Skills filtered by optional criteria.
   * Returns all Skills when called with no arguments.
   */
  listFiltered(filters?: { tags?: string[]; source?: RegistrySource }): Skill[] {
    let result = this.list();
    if (filters?.tags && filters.tags.length > 0) {
      result = result.filter((s) => s.meta.tags?.some((t) => filters.tags?.includes(t)));
    }
    if (filters?.source) {
      result = result.filter((s) => this.sources.get(s.meta.name)?.source === filters.source);
    }
    return result;
  }

  /**
   * Find a Skill by its slash command, returning undefined if no match.
   * If `modelAuto` is false, Skills with `disableModelInvocation: true`
   * are excluded unless the user explicitly requested them.
   * Disabled skills are never returned.
   */
  findSkill(slashCommand: string, opts?: { modelAuto?: boolean }): Skill | undefined {
    const skill = this.getBySlashCommand(slashCommand);
    if (!skill) return undefined;
    if (this.disabledNames.has(skill.meta.name)) return undefined;
    if (opts?.modelAuto && skill.meta.disableModelInvocation) return undefined;
    return skill;
  }
}
