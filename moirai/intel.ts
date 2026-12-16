import type { ProjectIntel } from './types';

/**
 * Build project intelligence by parsing file lists and package manifests.
 *
 * @param params - Source files and manifest contents.
 * @returns Built ProjectIntel context.
 */
export function projectIntel(params: {
  files: string[];
  packageJson?: string | null;
  cargoToml?: string | null;
}): ProjectIntel {
  const extCounts: Record<string, number> = {};
  for (const f of params.files) {
    const parts = f.split('.');
    const ext = parts.length > 1 ? parts.pop()?.toLowerCase() : null;
    if (ext) {
      extCounts[ext] = (extCounts[ext] ?? 0) + 1;
    }
  }

  let primaryLanguage = 'typescript'; // default
  let maxCount = 0;

  const langMapping: Record<string, string> = {
    rs: 'rust',
    py: 'python',
    go: 'go',
    ts: 'typescript',
    tsx: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
  };

  const counts: Record<string, number> = {};
  for (const [ext, count] of Object.entries(extCounts)) {
    const lang = langMapping[ext];
    if (lang) {
      counts[lang] = (counts[lang] ?? 0) + count;
    }
  }

  for (const [lang, count] of Object.entries(counts)) {
    if (count > maxCount) {
      maxCount = count;
      primaryLanguage = lang;
    }
  }

  // Fallback if no code files were mapped
  if (maxCount === 0) {
    if (params.cargoToml) {
      primaryLanguage = 'rust';
    } else if (params.packageJson) {
      primaryLanguage = 'typescript';
    }
  }

  const dependencyGraph: Record<string, string[]> = {};

  if (params.packageJson) {
    try {
      const parsed = JSON.parse(params.packageJson);
      const deps = {
        ...(parsed.dependencies ?? {}),
        ...(parsed.devDependencies ?? {}),
      };
      dependencyGraph['npm'] = Object.keys(deps);
    } catch {
      // Ignore invalid JSON
    }
  }

  if (params.cargoToml) {
    const cargoDeps: string[] = [];
    let inDepsSection = false;
    for (const line of params.cargoToml.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (
        trimmed.startsWith('[dependencies]') ||
        trimmed.startsWith('[dev-dependencies]') ||
        trimmed.startsWith('[workspace.dependencies]')
      ) {
        inDepsSection = true;
        continue;
      }
      if (trimmed.startsWith('[')) {
        inDepsSection = false;
        continue;
      }
      if (inDepsSection && trimmed && !trimmed.startsWith('#')) {
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx > 0) {
          const depName = trimmed.slice(0, eqIdx).trim();
          if (depName) {
            cargoDeps.push(depName);
          }
        }
      }
    }
    if (cargoDeps.length > 0) {
      dependencyGraph['cargo'] = cargoDeps;
    }
  }

  let projectType = 'unknown';
  if (params.cargoToml) {
    projectType = 'rust';
  } else if (params.packageJson) {
    projectType = 'node';
  }

  return {
    primaryLanguage,
    dependencyGraph,
    projectType,
  };
}
