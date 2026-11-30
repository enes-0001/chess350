// Pure clock functions (SDD §6.2 and §9, ADR-009). All values are integer ms.
// `now` is ALWAYS passed in, never read from a global (invariant #2).
// Backlog: S4-01 (F16). Tests T-C1..T-C6 use plain numbers for `now`, no timers.

import { otherColor, type Color, type Outcome, type TimeControl } from '../types';

export interface ClockState {
  /** Remaining time, excluding the currently running period. */
  whiteMs: number;
  blackMs: number;
  running: Color | null;
  /** Timestamp (ms) when `running` started; null when stopped. */
  turnStartedAt: number | null;
}

const msOf = (c: ClockState, color: Color): number => (color === 'white' ? c.whiteMs : c.blackMs);

const withMs = (c: ClockState, color: Color, ms: number): ClockState =>
  color === 'white' ? { ...c, whiteMs: ms } : { ...c, blackMs: ms };

/** Both sides get `initialMs`. Nothing runs yet: clocks start after ply 2 (A8). */
export function createClock(tc: TimeControl): ClockState {
  return { whiteMs: tc.initialMs, blackMs: tc.initialMs, running: null, turnStartedAt: null };
}

/** Remaining time of `color` at `now`. Negative once that side has run out of time. */
export function remaining(c: ClockState, color: Color, now: number): number {
  const base = msOf(c, color);
  if (c.running !== color || c.turnStartedAt === null) return base;
  return base - (now - c.turnStartedAt);
}

/** Starts `color`'s clock at `now` (SDD §9 rule 2: white's clock after ply 2). */
export function startFor(c: ClockState, color: Color, now: number): ClockState {
  return { ...c, running: color, turnStartedAt: now };
}

/**
 * Deduct elapsed, add increment (only if not flagged), switch side (SDD §9 rule 3).
 * While no clock runs (the first two plies) a move changes nothing.
 * A mover who is already out of time (but still within the grace) gets no increment and 0 ms.
 */
export function onMove(c: ClockState, mover: Color, now: number, tc: TimeControl): ClockState {
  if (c.running !== mover) return c;
  const left = remaining(c, mover, now);
  const next = withMs(c, mover, left > 0 ? left + tc.incrementMs : 0);
  return { ...next, running: otherColor(mover), turnStartedAt: now };
}

/** Returns the running colour if its remaining time is ≤ −graceMs, else null (SDD §9 rule 4). */
export function flagged(c: ClockState, now: number, graceMs: number): Color | null {
  if (c.running === null) return null;
  return remaining(c, c.running, now) <= -graceMs ? c.running : null;
}

/** Freezes remaining times (never below 0) and sets running = null (SDD §9 rule 5). */
export function stop(c: ClockState, now: number): ClockState {
  return {
    whiteMs: Math.max(0, remaining(c, 'white', now)),
    blackMs: Math.max(0, remaining(c, 'black', now)),
    running: null,
    turnStartedAt: null,
  };
}

/**
 * Result when `loser` runs out of time (SDD §9 rule 4, A5): the opponent wins, unless the
 * opponent cannot mate by any sequence of legal moves — then it is a draw.
 */
export function timeoutOutcome(loser: Color, opponentCanMate: boolean): Outcome {
  if (!opponentCanMate) {
    return { result: '1/2-1/2', termination: 'timeout-vs-insufficient', winner: null };
  }
  const winner = otherColor(loser);
  return { result: winner === 'white' ? '1-0' : '0-1', termination: 'timeout', winner };
}
