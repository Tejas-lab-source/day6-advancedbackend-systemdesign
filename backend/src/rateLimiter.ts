type Bucket = { tokens: number; updatedAt: number };

export type RateLimitResult = { allowed: boolean; remaining: number; retryAfterSeconds: number };

/**
 * Token bucket. Every client has a bucket of tokens and each request takes one.
 * Tokens come back at a steady speed. An empty bucket means 429.
 *
 * The buckets live in this process's memory. With several API servers they
 * must move to a shared store such as Redis (see docs/CONCEPT.md).
 */
export class TokenBucketLimiter {
  readonly capacity: number;
  readonly refillPerSecond: number;
  private buckets = new Map<string, Bucket>();

  constructor(options: { capacity: number; refillPerSecond: number }) {
    this.capacity = options.capacity;
    this.refillPerSecond = options.refillPerSecond;
  }

  /** `now` is a parameter so tests can move the clock without waiting. */
  take(client: string, now = performance.now()): RateLimitResult {
    const tokens = this.currentTokens(client, now);
    const allowed = tokens >= 1;
    const left = allowed ? tokens - 1 : tokens;
    this.buckets.set(client, { tokens: left, updatedAt: now });
    return {
      allowed,
      remaining: Math.floor(left),
      // Time until one full token is back. Retry-After only allows whole seconds.
      retryAfterSeconds: allowed ? 0 : Math.ceil((1 - left) / this.refillPerSecond),
    };
  }

  /** A full bucket equals no bucket, so we can forget it and free the memory. */
  removeFullBuckets(now = performance.now()): void {
    for (const client of this.buckets.keys()) {
      if (this.currentTokens(client, now) >= this.capacity) this.buckets.delete(client);
    }
  }

  get size(): number {
    return this.buckets.size;
  }

  // No timer is needed: we calculate the refill from the time that has passed.
  private currentTokens(client: string, now: number): number {
    const bucket = this.buckets.get(client);
    if (!bucket) return this.capacity;
    const secondsPassed = (now - bucket.updatedAt) / 1000;
    return Math.min(this.capacity, bucket.tokens + secondsPassed * this.refillPerSecond);
  }
}
