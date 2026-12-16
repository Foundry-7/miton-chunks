/**
 * Shared types for importers — each importer returns a structured set of
 * definitions that can be registered in the Skills, Commands, and Subagents
 * registries.
 */

import type { Skill, CommandDefinition, SubagentDefinition } from '../shared-types';

export interface ImportResult {
  skills: Skill[];
  commands: CommandDefinition[];
  subagents: SubagentDefinition[];
  /** Warnings encountered during import (non-fatal). */
  warnings: string[];
}

export interface ImportFile {
  name: string;
  content: string;
}

export interface ImportDirectoryReader {
  exists(path: string): Promise<boolean>;
  readDir(path: string): Promise<ImportFile[]>;
}
