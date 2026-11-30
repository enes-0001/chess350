// Clock text helpers (SDD §8.4, S4-06). Pure: the caller passes the milliseconds.
import type { TimeControl } from '@chess350/core';

/** Below this the display shows tenths and turns red. */
export const LOW_TIME_MS = 10_000;

const pad = (n: number) => String(n).padStart(2, '0');

/** 312_400 → "5:12", 9_340 → "0:09.3", 3_725_000 → "1:02:05". Never negative. */
export function formatClock(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped < LOW_TIME_MS) {
    // Floor to tenths so the display never shows more time than is left.
    const tenths = Math.floor(clamped / 100);
    return `0:${pad(Math.floor(tenths / 10))}.${tenths % 10}`;
  }
  const total = Math.floor(clamped / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** "5+3" (minutes + increment seconds), or "Untimed". */
export function timeControlLabel(tc: TimeControl | null): string {
  if (!tc) return 'Untimed';
  return `${tc.initialMs / 60_000}+${tc.incrementMs / 1000}`;
}

/** PGN TimeControl tag: seconds + increment, "-" when untimed (PGN spec 9.6.1). */
export function pgnTimeControl(tc: TimeControl | null): string {
  if (!tc) return '-';
  return `${tc.initialMs / 1000}+${tc.incrementMs / 1000}`;
}
