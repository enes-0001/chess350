// Token-bucket rate limiter (SDD §7.7).
// S5-01 wires it for chat:send (5 per 10 s per socket). S3-06 will reuse it
// for the rest of the handler pipeline (create/join/flood limits).
// Time is injected (invariant #3) so tests are deterministic.
export interface RateLimiterOpts {
  /** Burst size. */
  capacity: number;
  /** Sustained rate: tokens added per second. */
  refillPerSecond: number;
  now?: () => number;
  /** Entries past this count are pruned (oldest first). */
  maxKeys?: number;
}

interface Bucket {
  tokens: number;
  updatedAt: number;
  lastSeen: number;
}

export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly opts: RateLimiterOpts) {}

  /** Consumes one token for `key`. Returns true when the action is allowed. */
  take(key: string): boolean {
    const now = (this.opts.now ?? Date.now)();
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { tokens: this.opts.capacity, updatedAt: now, lastSeen: now };
      this.buckets.set(key, bucket);
      if (this.buckets.size > (this.opts.maxKeys ?? 1000)) this.prune();
    }
    bucket.tokens = Math.min(
      this.opts.capacity,
      bucket.tokens + ((now - bucket.updatedAt) / 1000) * this.opts.refillPerSecond,
    );
    bucket.updatedAt = now;
    bucket.lastSeen = now;
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }

  private prune(): void {
    const entries = [...this.buckets.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen);
    for (const [key] of entries.slice(0, Math.max(1, entries.length >> 1))) {
      this.buckets.delete(key);
    }
  }
}
