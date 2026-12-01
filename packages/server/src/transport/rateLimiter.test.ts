// Token-bucket unit tests (SDD §7.7, §16.2). Time is injected: no real waiting.
import { describe, expect, it } from 'vitest';
import { RateLimiter } from './rateLimiter';

describe('RateLimiter', () => {
  it('allows bursts up to capacity, then refills over time (chat: 5 per 10 s)', () => {
    let now = 1_000_000;
    const limit = new RateLimiter({ capacity: 5, refillPerSecond: 0.5, now: () => now });
    for (let i = 0; i < 5; i++) expect(limit.take('socket')).toBe(true);
    expect(limit.take('socket')).toBe(false);
    // +2 s restores exactly one token.
    now += 2000;
    expect(limit.take('socket')).toBe(true);
    expect(limit.take('socket')).toBe(false);
    // A long idle restores the full burst (capped, never more).
    now += 60_000;
    for (let i = 0; i < 5; i++) expect(limit.take('socket')).toBe(true);
    expect(limit.take('socket')).toBe(false);
  });

  it('tracks keys independently', () => {
    const limit = new RateLimiter({ capacity: 1, refillPerSecond: 1 });
    expect(limit.take('a')).toBe(true);
    expect(limit.take('a')).toBe(false);
    expect(limit.take('b')).toBe(true);
  });

  it('prunes old keys past maxKeys', () => {
    let now = 0;
    const limit = new RateLimiter({ capacity: 1, refillPerSecond: 1, now: () => now, maxKeys: 4 });
    for (let i = 0; i < 4; i++) {
      now += 1000;
      expect(limit.take(`k${i}`)).toBe(true);
    }
    now += 1000;
    expect(limit.take('k4')).toBe(true);
    expect(limit.take('k0')).toBe(true); // pruned earlier: full bucket again
  });
});
