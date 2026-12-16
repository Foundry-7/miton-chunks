/**
 * ID generation — thin wrapper over crypto.randomUUID with a fallback.
 *
 * Used by the executor for runId generation and available to the
 * editor for node / edge id generation.
 */

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback for environments without crypto.randomUUID (e.g. older jsdom).
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 10);
  return `${timestamp}-${random}`;
}
