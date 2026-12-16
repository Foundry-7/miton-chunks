// Type extracted Dec 2026 from Miton's @miton/shared so this chunk stands alone.

export interface Skill {
  meta: SkillMeta;
  /** The markdown body — injected as system prompt context. */
  body: string;
  /** Optional bundled resources for directory-based Skills. */
  resources?: SkillResources;
}
