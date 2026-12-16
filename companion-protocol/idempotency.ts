interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export interface CompanionIdempotencyCacheOptions {
  ttlMs: number;
  capacity: number;
}

export class CompanionIdempotencyCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();

  constructor(private readonly options: CompanionIdempotencyCacheOptions) {
    if (!Number.isSafeInteger(options.ttlMs) || options.ttlMs < 1) {
      throw new Error('Idempotency TTL must be a positive integer');
    }
    if (!Number.isSafeInteger(options.capacity) || options.capacity < 1) {
      throw new Error('Idempotency capacity must be a positive integer');
    }
  }

  get(key: string, now: number): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (now >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, now: number): void {
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: now + this.options.ttlMs });
    while (this.entries.size > this.options.capacity) {
      const oldest = this.entries.keys().next().value;
      if (typeof oldest === 'string') this.entries.delete(oldest);
    }
  }
}
