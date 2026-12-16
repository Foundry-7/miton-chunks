/** Per-file patch cap for hosted PR diffs (ADR-0273). */
export const PR_PATCH_MAX_CHARS = 64_000;
export const PR_FILE_LIST_LIMIT = 200;

export function capPatch(patch: string | null | undefined): {
  patch: string | null;
  truncated: boolean;
} {
  if (patch == null || patch.length === 0) return { patch: null, truncated: false };
  if (patch.length <= PR_PATCH_MAX_CHARS) return { patch, truncated: false };
  return { patch: patch.slice(0, PR_PATCH_MAX_CHARS), truncated: true };
}

/**
 * Split a multi-file unified diff (`diff --git a/… b/…` headers) into
 * per-path patch bodies. Used when a host only returns the whole-PR diff.
 */
export function splitMultiFilePatch(diff: string): ReadonlyMap<string, string> {
  const map = new Map<string, string[]>();
  let currentPath: string | null = null;
  let current: string[] = [];

  const flush = () => {
    if (currentPath !== null && current.length > 0) {
      map.set(currentPath, current);
    }
    current = [];
    currentPath = null;
  };

  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      flush();
      const match = /diff --git a\/(.+?) b\/(.+)$/.exec(line);
      currentPath = match?.[2] ?? match?.[1] ?? null;
      current = [line];
      continue;
    }
    if (currentPath !== null) current.push(line);
  }
  flush();

  const out = new Map<string, string>();
  for (const [path, lines] of map) {
    out.set(path, lines.join('\n'));
  }
  return out;
}
