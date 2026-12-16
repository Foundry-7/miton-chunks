/**
 * Tiny LRU cache (ADR-0262).
 *
 * Backs the embedding client so repeated queries — the QuickSwitcher
 * re-embeds on every keystroke, the index re-embeds unchanged chunks — do
 * not pay for a fresh model round-trip each time. Pure-TS, zero
 * dependencies, insertion-ordered via a `Map` (most-recently-used at the
 * tail).
 */
export class LruCache<K, V> {
  private readonly capacity: number;
  private readonly entries: Map<K, V> = new Map();

  constructor(capacity: number) {
    if (!Number.isFinite(capacity) || capacity < 1) {
      throw new Error(`LruCache capacity must be >= 1, got ${capacity}`);
    }
    this.capacity = Math.floor(capacity);
  }

  get size(): number {
    return this.entries.size;
  }

  /** Return the cached value and promote it to most-recently-used. */
  get(key: K): V | undefined {
    if (!this.entries.has(key)) return undefined;
    const value = this.entries.get(key) as V;
    // Re-insert to move to the tail (most recently used).
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  has(key: K): boolean {
    return this.entries.has(key);
  }

  /** Insert or update, evicting the least-recently-used entry when full. */
  set(key: K, value: V): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, value);
    while (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next();
      if (oldest.done === true) break;
      this.entries.delete(oldest.value);
    }
  }

  clear(): void {
    this.entries.clear();
  }
}
