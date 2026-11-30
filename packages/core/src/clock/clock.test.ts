// Test catalogue for the clock (SDD §9, §16.2). Backlog task S4-01.
// Plain numbers for `now` — no fake timers needed because the functions are pure.
import { describe, expect, it } from 'vitest';
import { CLOCK_GRACE_MS } from '../config';
import { ChessGame } from '../rules/chessGame';
import {
  createClock,
  flagged,
  onMove,
  remaining,
  startFor,
  stop,
  timeoutOutcome,
  type ClockState,
} from './clock';

const TC = { initialMs: 300_000, incrementMs: 3000 }; // 5+3
const T0 = 1_000_000;

/** Clock after both first moves: white's clock started at T0. */
const running = (): ClockState => startFor(createClock(TC), 'white', T0);

describe('clock (F16)', () => {
  it('createClock gives both sides the initial time and runs nothing', () => {
    const c = createClock(TC);
    expect(c).toEqual({ whiteMs: 300_000, blackMs: 300_000, running: null, turnStartedAt: null });
  });

  it('T-C1: clock does not run before ply 2', () => {
    let c = createClock(TC);
    c = onMove(c, 'white', T0 + 20_000, TC); // ply 1, 20 s later
    c = onMove(c, 'black', T0 + 45_000, TC); // ply 2
    expect(c).toEqual(createClock(TC));
    expect(remaining(c, 'white', T0 + 99_000)).toBe(300_000);
    expect(flagged(c, T0 + 10_000_000, CLOCK_GRACE_MS)).toBeNull();
  });

  it('T-C2: elapsed time is deducted, increment added, the other side starts', () => {
    const c = onMove(running(), 'white', T0 + 12_345, TC);
    expect(c).toEqual({
      whiteMs: 300_000 - 12_345 + 3000,
      blackMs: 300_000,
      running: 'black',
      turnStartedAt: T0 + 12_345,
    });
    expect(remaining(c, 'black', T0 + 12_345 + 1000)).toBe(299_000);
    expect(remaining(c, 'white', T0 + 99_999)).toBe(c.whiteMs); // not running: frozen
  });

  it('T-C3: no increment after a flag (move inside the grace period)', () => {
    const c = onMove(running(), 'white', T0 + 300_000 + 100, TC);
    expect(c.whiteMs).toBe(0);
    expect(c.running).toBe('black');
  });

  it('T-C4: flagged() respects CLOCK_GRACE_MS', () => {
    const c = running();
    expect(flagged(c, T0 + 300_000, CLOCK_GRACE_MS)).toBeNull(); // exactly 0 left
    expect(flagged(c, T0 + 300_000 + CLOCK_GRACE_MS - 1, CLOCK_GRACE_MS)).toBeNull();
    expect(flagged(c, T0 + 300_000 + CLOCK_GRACE_MS, CLOCK_GRACE_MS)).toBe('white');
  });

  it('T-C5: timeout vs insufficient material gives a draw', () => {
    // White flags; black has only king + knight → cannot mate → draw.
    const kn = ChessGame.fromFen('4k3/8/8/8/8/8/4n3/4K2R w - - 0 1');
    expect(timeoutOutcome('white', kn.canMate('black'))).toEqual({
      result: '1/2-1/2',
      termination: 'timeout-vs-insufficient',
      winner: null,
    });
    // Black flags; white has a rook → white wins on time.
    expect(timeoutOutcome('black', kn.canMate('white'))).toEqual({
      result: '1-0',
      termination: 'timeout',
      winner: 'white',
    });
  });

  it('T-C6: stop() freezes remaining times, never below 0', () => {
    const c = stop(onMove(running(), 'white', T0 + 10_000, TC), T0 + 25_000);
    expect(c).toEqual({ whiteMs: 293_000, blackMs: 285_000, running: null, turnStartedAt: null });
    expect(remaining(c, 'black', T0 + 999_999)).toBe(285_000);
    expect(stop(running(), T0 + 400_000).whiteMs).toBe(0);
  });
});
