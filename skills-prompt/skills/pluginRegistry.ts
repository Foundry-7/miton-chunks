/**
 * PluginRegistry — generic source-tracked registry (ADR-0087).
 *
 * Extracted from the duplicate logic in `SkillRegistry` and
 * `CommandRegistry`. Both registries shared the same
 * `register`/`unregister`/`get`/`has`/`list`/`listEnabled`/`enable`/
 * `disable`/`isEnabled`/`listSources`/`getSource`/`size` API surface
 * with identical `sources` Map and `disabledNames` Set fields.
 */

import type { RegistrySource, RegistryEntrySource } from './shared-types';

export class PluginRegistry<T> {
  protected readonly items = new Map<string, T>();
  protected readonly sources = new Map<string, RegistryEntrySource>();
  protected readonly disabledNames = new Set<string>();

  constructor(private readonly getName: (item: T) => string) {}

  /** Register an item. Overwrites any existing item with the same name. */
  register(item: T, opts?: { source?: RegistrySource; pluginId?: string }): void {
    const name = this.getName(item);
    this.items.set(name, item);
    this.sources.set(name, {
      source: opts?.source ?? 'user',
      pluginId: opts?.pluginId,
      registeredAt: Date.now(),
    });
  }

  /**
   * Look up the raw item by name without consulting the enabled/disabled
   * state. Subclasses use this when `unregister(name)` needs to inspect
   * the item before removing it (e.g. to clear secondary indices). Public
   * consumers should use `get()` instead — it returns the same value but
   * makes the intent clearer at the call site.
   */
  protected getItem(name: string): T | undefined {
    return this.items.get(name);
  }

  /** Unregister an item by name. */
  unregister(name: string): void {
    this.items.delete(name);
    this.sources.delete(name);
    this.disabledNames.delete(name);
  }

  /** Get an item by name. */
  get(name: string): T | undefined {
    return this.items.get(name);
  }

  /** Check if an item is registered. */
  has(name: string): boolean {
    return this.items.has(name);
  }

  /** List all registered items regardless of enabled state. */
  list(): T[] {
    return [...this.items.values()];
  }

  /** List only items that are currently enabled. */
  listEnabled(): T[] {
    return [...this.items.values()].filter((item) => !this.disabledNames.has(this.getName(item)));
  }

  /** Enable an item by name. No-op if the item is not registered. */
  enable(name: string): void {
    this.disabledNames.delete(name);
  }

  /** Disable an item by name. No-op if the item is not registered. */
  disable(name: string): void {
    if (this.items.has(name)) {
      this.disabledNames.add(name);
    }
  }

  /** Return true when the named item is registered and not disabled. */
  isEnabled(name: string): boolean {
    return this.items.has(name) && !this.disabledNames.has(name);
  }

  /** List all source entries. */
  listSources(): RegistryEntrySource[] {
    return [...this.sources.values()];
  }

  /** Get the source metadata for an item by name. */
  getSource(name: string): RegistryEntrySource | undefined {
    return this.sources.get(name);
  }

  /** Number of registered items. */
  get size(): number {
    return this.items.size;
  }
}
