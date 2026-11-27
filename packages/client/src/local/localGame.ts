// Local (offline) game state (SDD §8.5; backlog S2-03, S2-04, S2-06, S4-06).
// A pure reducer over the UCI move list: all rules come from core's ChessGame.
// `startFen` is null for a standard game, or the start position of a handicap game (S2-10).
// Clocks (S4-06) use core's pure clock functions; the screen passes `now` (Date.now(), so a
// saved clock still makes sense after a reload). Undo/redo only in untimed games (A9).
import {
  ChessGame,
  createClock,
  flagged,
  onMove,
  otherColor,
  startFor,
  stop,
  timeControlSchema,
  timeoutOutcome,
  type ClockState,
  type Color,
  type Outcome,
  type TimeControl,
  type Uci,
} from '@chess350/core';

export interface LocalState {
  moves: Uci[];
  /** Moves undone most recently first; cleared by any new move. */
  redo: Uci[];
  /** Ply being reviewed, or null when showing the live position. */
  viewPly: number | null;
  /** Start position: null = standard, otherwise a handicap position from core's handicapFen. */
  startFen: string | null;
  /** null = untimed. */
  timeControl: TimeControl | null;
  /** null for untimed games. Starts after both first moves, like online (A8). */
  clock: ClockState | null;
  /** Side whose clock is paused, or null. A paused clock has `running: null`. */
  pausedFor: Color | null;
  /** Set when a side ran out of time (the rules cannot see that). */
  timeout: Outcome | null;
}

export type LocalAction =
  | { type: 'move'; uci: Uci; now?: number }
  | { type: 'undo' }
  | { type: 'redo' }
  /**
   * New game. `startFen` sets up a handicap game (omitted or null = standard start).
   * `timeControl` omitted keeps the current one, so "New game" is a rematch on the same clock.
   */
  | { type: 'reset'; startFen?: string | null; timeControl?: TimeControl | null }
  | { type: 'view'; ply: number | null }
  /** Checks the running clock; ends the game if that side has run out of time. */
  | { type: 'flag'; now: number }
  | { type: 'pause'; now: number }
  | { type: 'resume'; now: number };

export const initialLocalState: LocalState = {
  moves: [],
  redo: [],
  viewPly: null,
  startFen: null,
  timeControl: null,
  clock: null,
  pausedFor: null,
  timeout: null,
};

/** The game after `moves` (default: all live moves) from the state's start position. */
export function gameOf(state: LocalState, moves: readonly Uci[] = state.moves): ChessGame {
  return new ChessGame(moves, state.startFen ?? undefined);
}

/** How the game ended (rules first, then time), or null while it goes on. */
export function outcomeOf(state: LocalState, game: ChessGame = gameOf(state)): Outcome | null {
  return game.outcomeByRules() ?? state.timeout;
}

/** `loser` ran out of time: freeze the clock and record the result. */
function onTime(state: LocalState, loser: Color, now: number): LocalState {
  const game = gameOf(state);
  return {
    ...state,
    clock: state.clock ? stop(state.clock, now) : null,
    timeout: timeoutOutcome(loser, game.canMate(otherColor(loser))),
    viewPly: null,
  };
}

export function localReducer(state: LocalState, action: LocalAction): LocalState {
  switch (action.type) {
    case 'move': {
      if (state.viewPly !== null || state.pausedFor !== null) return state; // read-only
      const game = gameOf(state);
      if (outcomeOf(state, game)) return state;
      const now = action.now ?? 0;
      // No grace locally: the move is too late once the clock shows 0.
      if (state.clock && flagged(state.clock, now, 0) === game.turn) {
        return onTime(state, game.turn, now);
      }
      const mover = game.turn;
      if (!game.tryMove(action.uci).ok) return state;

      let clock = state.clock;
      if (clock && state.timeControl) {
        clock = onMove(clock, mover, now, state.timeControl);
        if (game.ply === 2) clock = startFor(clock, 'white', now);
        if (game.outcomeByRules()) clock = stop(clock, now);
      }
      return { ...state, moves: [...state.moves, action.uci], redo: [], viewPly: null, clock };
    }
    case 'undo': {
      const last = state.moves.at(-1);
      if (last === undefined || state.timeControl) return state;
      return {
        ...state,
        moves: state.moves.slice(0, -1),
        redo: [last, ...state.redo],
        viewPly: null,
      };
    }
    case 'redo': {
      const [next, ...rest] = state.redo;
      if (next === undefined || state.timeControl) return state;
      return { ...state, moves: [...state.moves, next], redo: rest, viewPly: null };
    }
    case 'reset': {
      const timeControl = action.timeControl === undefined ? state.timeControl : action.timeControl;
      return {
        ...initialLocalState,
        startFen: action.startFen ?? null,
        timeControl,
        clock: timeControl ? createClock(timeControl) : null,
      };
    }
    case 'view': {
      if (action.ply === null) return { ...state, viewPly: null };
      const ply = Math.max(0, Math.min(action.ply, state.moves.length));
      return { ...state, viewPly: ply === state.moves.length ? null : ply };
    }
    case 'flag': {
      if (!state.clock || state.timeout) return state;
      const loser = flagged(state.clock, action.now, 0);
      return loser ? onTime(state, loser, action.now) : state;
    }
    case 'pause': {
      const running = state.clock?.running;
      if (!state.clock || !running || outcomeOf(state)) return state;
      if (flagged(state.clock, action.now, 0)) return onTime(state, running, action.now);
      return { ...state, clock: stop(state.clock, action.now), pausedFor: running };
    }
    case 'resume': {
      if (!state.clock || !state.pausedFor) return state;
      return {
        ...state,
        clock: startFor(state.clock, state.pausedFor, action.now),
        pausedFor: null,
      };
    }
  }
}

// ---- persistence: a refresh must not lose the game (per-device convenience only) ----

const STORAGE_KEY = '350chess:local-game';

const isColor = (v: unknown): v is Color => v === 'white' || v === 'black';
const isMs = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

function parseClock(v: unknown): ClockState | null {
  if (typeof v !== 'object' || v === null) return null;
  const c = v as Record<string, unknown>;
  if (!isMs(c.whiteMs) || !isMs(c.blackMs)) return null;
  const running = isColor(c.running) ? c.running : null;
  const turnStartedAt = isMs(c.turnStartedAt) ? c.turnStartedAt : null;
  if ((running === null) !== (turnStartedAt === null)) return null;
  return { whiteMs: c.whiteMs, blackMs: c.blackMs, running, turnStartedAt };
}

function parseTimeout(v: unknown): Outcome | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Outcome;
  if (o.termination === 'timeout' && isColor(o.winner)) {
    return timeoutOutcome(otherColor(o.winner), true);
  }
  if (o.termination === 'timeout-vs-insufficient') return timeoutOutcome('white', false);
  return null;
}

export function loadLocalState(): LocalState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return initialLocalState;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const moves = Array.isArray(parsed.moves) ? parsed.moves.map(String) : [];
    const redo = Array.isArray(parsed.redo) ? parsed.redo.map(String) : [];
    // Games saved before S2-10 have no startFen: they are standard games.
    const startFen = typeof parsed.startFen === 'string' ? parsed.startFen : null;
    // Throws if the stored data is not a valid game (bad FEN or a move that does not fit it).
    new ChessGame([...moves, ...redo], startFen ?? undefined);

    // Games saved before S4-06 have no clock: they are untimed.
    const tc = timeControlSchema.safeParse(parsed.timeControl);
    const timeControl = tc.success ? tc.data : null;
    let clock = timeControl ? (parseClock(parsed.clock) ?? createClock(timeControl)) : null;
    let pausedFor = timeControl && isColor(parsed.pausedFor) ? parsed.pausedFor : null;
    // A clock that was still running (the page closed without pausing it) comes back paused
    // at its last move: time while the page was closed is not charged.
    if (clock?.running) {
      pausedFor = clock.running;
      clock = { ...clock, running: null, turnStartedAt: null };
    }
    return {
      moves,
      redo: timeControl ? [] : redo,
      viewPly: null,
      startFen,
      timeControl,
      clock,
      pausedFor,
      timeout: timeControl ? parseTimeout(parsed.timeout) : null,
    };
  } catch {
    return initialLocalState;
  }
}

export function saveLocalState(state: LocalState): void {
  try {
    const { moves, redo, startFen, timeControl, clock, pausedFor, timeout } = state;
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ moves, redo, startFen, timeControl, clock, pausedFor, timeout }),
    );
  } catch {
    // Storage unavailable (private mode, quota): the game still works, it just won't survive a reload.
  }
}
