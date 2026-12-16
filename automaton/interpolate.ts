/**
 * Variable interpolation — resolves $nodeId.field, ${nodeId.field},
 * $vault.X, and ${vault.X} references in a template string against a
 * map of resolved node outputs and an optional vault map.
 *
 * A reference to a node that has not yet produced output is an error.
 * A reference to a field that does not exist on the output object
 * resolves to the string "[undefined]".
 *
 * A $vault.X reference resolves to the vault value for key X.
 * If the vault map is not provided or the key is missing, resolves
 * to "[vault:missing]".
 */

import type { NodeOutput } from './schema';

const BRACED_RE = /\$\{([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_.]+)\}/g;
const PLAIN_RE = /\$([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_.]+)(?=[^a-zA-Z0-9_.]|$)/g;

const VAULT_BRACED_RE = /\$\{vault\.([a-zA-Z0-9_]+)\}/g;
const VAULT_PLAIN_RE = /\$vault\.([a-zA-Z0-9_]+)(?=[^a-zA-Z0-9_]|$)/g;

/**
 * Get a nested property from an object by dot-separated path.
 * Returns `undefined` if the path does not exist.
 */
function getNestedValue(obj: unknown, path: string): unknown {
  const parts = path.split('.');
  let current: unknown = obj;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/**
 * Resolve all $nodeId.field and ${nodeId.field} references in `template`.
 *
 * @param template  The string to interpolate.
 * @param outputs   Map of nodeId → NodeOutput produced by the executor so far.
 * @param vault     Optional map of vault key → value for $vault.X interpolation.
 * @returns         The interpolated string.
 * @throws          If a referenced nodeId is not present in `outputs`.
 */
export function interpolate(
  template: string,
  outputs: ReadonlyMap<string, NodeOutput>,
  vault?: ReadonlyMap<string, string>,
): string {
  // Process vault refs first ($vault.X / ${vault.X})
  let result = template;

  result = result.replace(VAULT_BRACED_RE, (_match, key: string) => {
    return resolveVaultRef(key, vault);
  });

  result = result.replace(VAULT_PLAIN_RE, (_match, key: string) => {
    return resolveVaultRef(key, vault);
  });

  // Process braced refs (${...}), then plain refs ($...)
  result = result.replace(BRACED_RE, (_match, nodeId: string, fieldPath: string) => {
    return resolveRef(nodeId, fieldPath, outputs);
  });

  result = result.replace(PLAIN_RE, (_match, nodeId: string, fieldPath: string) => {
    return resolveRef(nodeId, fieldPath, outputs);
  });

  return result;
}

function resolveVaultRef(key: string, vault?: ReadonlyMap<string, string>): string {
  if (!vault) {
    return '[vault:missing]';
  }
  const value = vault.get(key);
  if (value === undefined) {
    return '[vault:missing]';
  }
  return value;
}

function resolveRef(
  nodeId: string,
  fieldPath: string,
  outputs: ReadonlyMap<string, NodeOutput>,
): string {
  const nodeOutput = outputs.get(nodeId);
  if (!nodeOutput) {
    throw new Error(
      `interpolate: referenced node "${nodeId}" has no output yet. ` +
        `Available nodes: [${[...outputs.keys()].join(', ')}]`,
    );
  }

  // Special case: $nodeId._ means the whole output value
  if (fieldPath === '_') {
    return stringify(nodeOutput.value);
  }

  const value = getNestedValue(nodeOutput.value, fieldPath);
  if (value === undefined) {
    return '[undefined]';
  }
  return stringify(value);
}

function stringify(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
