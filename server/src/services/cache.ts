export interface CachedUrlEntry {
  webhookUrl?: string | null;
  slug: string;
  destinationUrl: string;
  abDestinationUrl?: string | null;
  abSplitPercent?: number;
  expiresAt: string | null;
  maxClicks?: number | null;
  clicks?: number;
}

interface InternalEntry {
  value: CachedUrlEntry;
  cacheExpiresAtMs: number;
}

export interface CacheStats {
  webhookUrl?: string | null;
  size: number;
  maxSize: number;
  hits: number;
  misses: number;
  hitRate: number;
}

export class LruUrlCache {
  private readonly store = new Map<string, InternalEntry>();
  private hits = 0;
  private misses = 0;

  constructor(
    private readonly maxSize = 1000,
    private readonly defaultTtlMs = 5 * 60 * 1000
  ) {}

  get(slug: string): CachedUrlEntry | null {
  webhookUrl?: string | null;
    const entry = this.store.get(slug);
    if (!entry) {
      this.misses++;
      return null;
    }

    const now = Date.now();
    const linkExpired =
      entry.value.expiresAt !== null &&
      new Date(entry.value.expiresAt).getTime() <= now;
    const clickLimitReached =
      entry.value.maxClicks !== null &&
      entry.value.maxClicks !== undefined &&
      (entry.value.clicks ?? 0) >= entry.value.maxClicks;

    if (now >= entry.cacheExpiresAtMs || linkExpired || clickLimitReached) {
      this.store.delete(slug);
      this.misses++;
      return null;
    }

    this.store.delete(slug);
    this.store.set(slug, entry);
    this.hits++;
    return entry.value;
  }

  set(slug: string, value: CachedUrlEntry): void {
  webhookUrl?: string | null;
    const now = Date.now();
    let ttlMs = this.defaultTtlMs;

    if (value.expiresAt) {
      const remainingMs = new Date(value.expiresAt).getTime() - now;
      if (remainingMs <= 0) return;
      ttlMs = Math.min(ttlMs, remainingMs);
    }

    if (
      value.maxClicks !== null &&
      value.maxClicks !== undefined &&
      (value.clicks ?? 0) >= value.maxClicks
    ) {
      return;
    }

    if (this.store.has(slug)) {
      this.store.delete(slug);
    } else if (this.store.size >= this.maxSize) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey) this.store.delete(oldestKey);
    }

    this.store.set(slug, {
      value,
      cacheExpiresAtMs: now + ttlMs,
    });
  }

  incrementClick(slug: string): void {
    const entry = this.store.get(slug);
    if (!entry) return;
    entry.value.clicks = (entry.value.clicks ?? 0) + 1;
    if (
      entry.value.maxClicks !== null &&
      entry.value.maxClicks !== undefined &&
      entry.value.clicks >= entry.value.maxClicks
    ) {
      this.store.delete(slug);
    }
  }

  delete(slug: string): void {
    this.store.delete(slug);
  }

  getStats(): CacheStats {
    const total = this.hits + this.misses;
    return {
      size: this.store.size,
      maxSize: this.maxSize,
      hits: this.hits,
      misses: this.misses,
      hitRate: total === 0 ? 0 : Number(((this.hits / total) * 100).toFixed(1)),
    };
  }
}

export const urlCache = new LruUrlCache();


