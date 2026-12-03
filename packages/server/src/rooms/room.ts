// Room aggregate (SDD §7.2–§7.5, §10). ALL "who may do what when" rules live here.
// Rules for this file:
//   - no `await` anywhere in command handling (invariant #4)
//   - time only via injected TimeSource/Scheduler (invariant #3, enforced by ESLint)
//   - every change bumps `version` (invariant #6) — always through `changed()`
// Backlog: S3-01 (seats/join), S3-02 (moves), S3-03 (resign/draw/abort), S4-02 (clocks),
// S4-03 (abandon timer, still to do).

import {
  CHAT_HISTORY,
  CLOCK_GRACE_MS,
  ChessGame,
  FIRST_MOVE_TIMEOUT_MS,
  MAX_SPECTATORS,
  createClock,
  fail,
  flagged,
  ok,
  onMove,
  otherColor,
  remaining,
  startFor,
  stop,
  timeoutOutcome,
  type Ack,
  type ChatMessage,
  type ClockState,
  type Color,
  type Outcome,
  type Presence,
  type Role,
  type RoomState,
  type RoomStatus,
  type TimeControl,
} from '@chess350/core';
import { hashToken, newToken, tokenMatches } from '../infra/ids';
import type { Scheduler, TimerHandle, TimeSource } from '../infra/time';

export interface Seat {
  tokenHash: string;
  /** A seat may be open in several tabs. */
  sockets: Set<string>;
  disconnectedAt: number | null;
}

export interface RoomDeps {
  time: TimeSource;
  scheduler: Scheduler;
  /** Called after every state change (version bump), including timer-driven ones. */
  onChange?: (room: Room) => void;
}

export interface JoinResult {
  role: Role;
  /** Only when a new seat was just created for this socket. */
  token?: string;
}

const GAME_OVER = () => fail('GAME_OVER', 'The game is already over.');

export class Room {
  version = 0;
  status: RoomStatus = 'waiting';
  readonly seats: { white: Seat | null; black: Seat | null } = { white: null, black: null };
  readonly spectators = new Set<string>();
  game: ChessGame;
  clock: ClockState | null = null;
  drawOfferBy: Color | null = null;
  takebackOfferBy: Color | null = null;
  rematchOfferBy: Color | null = null;
  outcome: Outcome | null = null;
  endedAt: number | null = null;
  readonly chat: ChatMessage[] = [];
  private chatSeq = 0;
  readonly timers: { firstMove?: TimerHandle; flag?: TimerHandle; abandon?: TimerHandle } = {};
  readonly createdAt: number;
  lastActivityAt: number;
  /** A11: a player may offer a draw at most once per own move. Reset when that player moves. */
  private readonly drawOfferedSinceMove: Record<Color, boolean> = { white: false, black: false };

  constructor(
    readonly code: string,
    readonly timeControl: TimeControl | null,
    private readonly deps: RoomDeps,
    /** Handicap start position (S2-10), already validated by core's handicapStart. */
    readonly startFen: string | null = null,
  ) {
    this.game = startFen ? ChessGame.fromFen(startFen) : new ChessGame();
    this.clock = timeControl ? createClock(timeControl) : null;
    this.createdAt = deps.time.now();
    this.lastActivityAt = this.createdAt;
  }

  // ---------------------------------------------------------------- seats & presence

  /** Creates the creator's seat (SDD §7.4 step 1). Returns the token to hand out once. */
  createSeat(color: Color): string {
    const token = newToken();
    this.seats[color] = { tokenHash: hashToken(token), sockets: new Set(), disconnectedAt: null };
    return token;
  }

  /** The seat colour a socket is bound to, or null for spectators / strangers. */
  colorOf(socketId: string): Color | null {
    if (this.seats.white?.sockets.has(socketId)) return 'white';
    if (this.seats.black?.sockets.has(socketId)) return 'black';
    return null;
  }

  /**
   * The only way to bind a socket to this room (invariant #11, SDD §7.4 step 3):
   * valid token → its seat; otherwise the empty seat (game starts); otherwise spectator.
   */
  join(socketId: string, token?: string): Ack<JoinResult> {
    const now = this.deps.time.now();

    for (const color of ['white', 'black'] as const) {
      const seat = this.seats[color];
      if (seat && token && tokenMatches(token, seat.tokenHash)) {
        this.spectators.delete(socketId);
        seat.sockets.add(socketId);
        seat.disconnectedAt = null;
        this.lastActivityAt = now;
        return ok({ role: color });
      }
    }

    const empty: Color | null =
      this.status !== 'waiting'
        ? null
        : this.seats.white === null
          ? 'white'
          : this.seats.black === null
            ? 'black'
            : null;
    if (empty) {
      const newSeatToken = this.createSeat(empty);
      this.seats[empty]!.sockets.add(socketId);
      this.status = 'active';
      this.armFirstMoveTimer();
      this.changed();
      return ok({ role: empty, token: newSeatToken });
    }

    if (this.spectators.size >= MAX_SPECTATORS) {
      return fail('ROOM_FULL', 'This game is full: both seats and all spectator places are taken.');
    }
    this.spectators.add(socketId);
    this.lastActivityAt = now;
    return ok({ role: 'spectator' });
  }

  /** A socket disconnected or switched rooms. Returns true when presence changed. */
  leave(socketId: string): boolean {
    for (const color of ['white', 'black'] as const) {
      const seat = this.seats[color];
      if (seat?.sockets.delete(socketId)) {
        if (seat.sockets.size === 0) seat.disconnectedAt = this.deps.time.now();
        // S4-03: arm the abandon timer here (RECONNECT_GRACE_MS) during an active game.
        return true;
      }
    }
    return this.spectators.delete(socketId);
  }

  presence(): Presence {
    return {
      white: (this.seats.white?.sockets.size ?? 0) > 0,
      black: (this.seats.black?.sockets.size ?? 0) > 0,
      spectators: this.spectators.size,
    };
  }

  /** True when nobody is connected (used by the sweep). */
  get empty(): boolean {
    const p = this.presence();
    return !p.white && !p.black && p.spectators === 0;
  }

  // ---------------------------------------------------------------- game commands

  move(seat: Color, uci: string, ply: number): Ack {
    if (this.status === 'finished' || this.status === 'aborted') return GAME_OVER();
    if (this.status === 'waiting') return fail('NOT_ALLOWED', 'Waiting for an opponent.');

    // Idempotent retry (invariant #7): same seat, same ply, same move → ok, not re-applied.
    const earlier = this.game.history[ply];
    if (earlier && earlier.uci === uci && colorOfPly(ply) === seat) return ok(undefined);

    if (this.game.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn.');
    if (ply !== this.game.ply) {
      return fail('STALE_PLY', `Expected ply ${this.game.ply}, got ${ply}. Resync.`);
    }

    // SDD §9 rule 3: a move that arrives after the flag (plus grace) loses on time.
    // The flag timer normally fires first; this covers a move racing it.
    const now = this.deps.time.now();
    if (this.clock && flagged(this.clock, now, CLOCK_GRACE_MS) === seat) {
      this.finishOnTime(seat);
      this.changed();
      return GAME_OVER();
    }

    if (!this.game.tryMove(uci).ok) return fail('ILLEGAL_MOVE', `Illegal move: ${uci}`);
    this.advanceClock(seat, now);

    this.drawOfferedSinceMove[seat] = false;
    // A11: a move by the player who received the offer declines it.
    if (this.drawOfferBy === otherColor(seat)) this.drawOfferBy = null;

    const outcome = this.game.outcomeByRules();
    if (outcome) {
      this.finish(outcome);
    } else if (this.game.ply === 1) {
      this.armFirstMoveTimer(); // now black must make a first move
    } else if (this.game.ply === 2) {
      this.clearTimer('firstMove');
    }
    this.changed();
    return ok(undefined);
  }

  /** Allowed only before both players have moved (SDD §10). */
  abort(seat: Color): Ack {
    void seat;
    if (this.status === 'finished' || this.status === 'aborted') return GAME_OVER();
    if (this.status !== 'active') return fail('NOT_ALLOWED', 'The game has not started yet.');
    if (this.game.ply >= 2) return fail('NOT_ALLOWED', 'Too late to abort. You can resign.');
    this.end('aborted', { result: null, termination: 'abort', winner: null });
    this.changed();
    return ok(undefined);
  }

  resign(seat: Color): Ack {
    if (this.status === 'finished' || this.status === 'aborted') return GAME_OVER();
    if (this.status !== 'active') return fail('NOT_ALLOWED', 'The game has not started yet.');
    if (this.game.ply < 2) return fail('NOT_ALLOWED', 'No moves yet: abort the game instead.');
    const winner = otherColor(seat);
    this.finish({ result: winner === 'white' ? '1-0' : '0-1', termination: 'resign', winner });
    this.changed();
    return ok(undefined);
  }

  draw(seat: Color, action: 'offer' | 'accept' | 'decline'): Ack {
    if (this.status === 'finished' || this.status === 'aborted') return GAME_OVER();
    if (this.status !== 'active') return fail('NOT_ALLOWED', 'The game has not started yet.');

    if (action === 'offer') {
      if (this.drawOfferBy !== null) return fail('NOT_ALLOWED', 'A draw offer is already pending.');
      if (this.drawOfferedSinceMove[seat]) {
        return fail('NOT_ALLOWED', 'You can offer a draw once per move.');
      }
      this.drawOfferBy = seat;
      this.drawOfferedSinceMove[seat] = true;
      this.changed();
      return ok(undefined);
    }

    if (this.drawOfferBy !== otherColor(seat)) {
      return fail('NOT_ALLOWED', 'There is no draw offer from your opponent.');
    }
    if (action === 'accept') {
      this.finish({ result: '1/2-1/2', termination: 'agreement', winner: null });
    } else {
      this.drawOfferBy = null;
    }
    this.changed();
    return ok(undefined);
  }

  /**
   * Rematch offer / accept / decline (client-requested extra, Dec 2026).
   * Only after the game is over. Accepting starts a fresh game in the same
   * room (same seats and colours). Declining clears the offer — by either
   * player, so the offerer can also withdraw it.
   */
  rematch(seat: Color, action: 'offer' | 'accept' | 'decline'): Ack {
    if (this.status !== 'finished' && this.status !== 'aborted') {
      return fail('NOT_ALLOWED', 'Finish the game first.');
    }
    if (action === 'offer') {
      this.rematchOfferBy = seat;
      this.changed();
      return ok(undefined);
    }
    if (this.rematchOfferBy === null) {
      return fail('NOT_ALLOWED', 'There is no rematch offer to answer.');
    }
    if (action === 'accept' && this.rematchOfferBy === seat) {
      return fail('NOT_ALLOWED', 'Your opponent must accept the rematch.');
    }
    if (action === 'accept') {
      this.rematchOfferBy = null;
      this.resetForRematch();
      return ok(undefined);
    }
    this.rematchOfferBy = null;
    this.changed();
    return ok(undefined);
  }

  /**
   * Starts a fresh game in the same room: new rules position (same handicap
   * start, if any), fresh clocks, cleared offers, result and timers, and a
   * new 30 s first-move window for white. Seats and colours stay put, so both
   * clients stay in sync through the normal versioned snapshots.
   */
  private resetForRematch(): void {
    this.game = this.startFen ? ChessGame.fromFen(this.startFen) : new ChessGame();
    this.clock = this.timeControl ? createClock(this.timeControl) : null;
    this.status = 'active';
    this.outcome = null;
    this.endedAt = null;
    this.drawOfferBy = null;
    this.takebackOfferBy = null;
    this.drawOfferedSinceMove.white = false;
    this.drawOfferedSinceMove.black = false;
    this.clearTimer('flag');
    this.clearTimer('abandon');
    this.armFirstMoveTimer();
    this.lastActivityAt = this.deps.time.now();
    this.changed();
  }
  /** Only the creator, only while waiting for an opponent. The caller deletes the room. */
  canCancel(seat: Color | null): Ack {
    if (this.status !== 'waiting') return fail('NOT_ALLOWED', 'The game has already started.');
    if (seat === null) return fail('NOT_ALLOWED', 'Only the creator can cancel.');
    return ok(undefined);
  }

  /** Stops all timers (room deleted). */
  dispose(): void {
    this.clearTimer('firstMove');
    this.clearTimer('flag');
    this.clearTimer('abandon');
  }

  /**
   * Appends a chat message (S5-01, F17). Anyone in the room may send — players
   * and spectators, in any status except deleted (the room object is gone
   * then). Length/emptiness are enforced by the zod schema, not here; the
   * text is stored verbatim and rendered as plain text by clients (T-P7).
   * Chat travels on the dedicated chat:message event, not in versioned
   * snapshots (like presence), so no version bump — but it does refresh
   * lastActivityAt so a lively post-game chat is not swept as inactive.
   */
  chatSend(from: Role, text: string): ChatMessage {
    const msg: ChatMessage = { id: this.chatSeq++, from, text, at: this.deps.time.now() };
    this.chat.push(msg);
    if (this.chat.length > CHAT_HISTORY) {
      this.chat.splice(0, this.chat.length - CHAT_HISTORY);
    }
    this.lastActivityAt = this.deps.time.now();
    return msg;
  }

  // ---------------------------------------------------------------- snapshot

  /** Public snapshot for broadcasting (SDD §11.5). Never contains tokens (invariant #8). */
  snapshot(withChat = false): RoomState {
    const last = this.game.history.at(-1);
    const state: RoomState = {
      v: this.version,
      code: this.code,
      status: this.status,
      timeControl: this.timeControl,
      startFen: this.startFen,
      fen: this.game.fen,
      moves: this.game.history.map((m) => ({ uci: m.uci, san: m.san })),
      turn: this.game.turn,
      ply: this.game.ply,
      inCheck: this.game.inCheck(),
      lastMove: last ? { from: last.uci.slice(0, 2), to: last.uci.slice(2, 4) } : null,
      clock: this.clockSnapshot(),
      presence: this.presence(),
      seatsTaken: { white: this.seats.white !== null, black: this.seats.black !== null },
      drawOfferBy: this.drawOfferBy,
      takebackOfferBy: this.takebackOfferBy,
      rematchOfferBy: this.rematchOfferBy,
      outcome: this.outcome,
      endedAt: this.endedAt,
    };
    if (withChat) state.chat = [...this.chat];
    return state;
  }

  /** SDD §9 rule 6: remaining times computed at send time; the client only interpolates. */
  private clockSnapshot(): RoomState['clock'] {
    const c = this.clock;
    if (!c) return null;
    const now = this.deps.time.now();
    return {
      whiteMs: Math.max(0, remaining(c, 'white', now)),
      blackMs: Math.max(0, remaining(c, 'black', now)),
      running: c.running,
    };
  }

  // ---------------------------------------------------------------- internals

  private changed(): void {
    this.version++;
    this.lastActivityAt = this.deps.time.now();
    this.deps.onChange?.(this);
  }

  /** S4-02: deduct the mover's time; white's clock starts after ply 2 (SDD §9 rules 2–3). */
  private advanceClock(mover: Color, now: number): void {
    if (!this.clock || !this.timeControl) return;
    this.clock = onMove(this.clock, mover, now, this.timeControl);
    if (this.game.ply === 2) this.clock = startFor(this.clock, 'white', now);
    this.armFlagTimer();
  }

  /** `loser` ran out of time: timeout, or a draw if the opponent cannot mate (A5). */
  private finishOnTime(loser: Color): void {
    this.finish(timeoutOutcome(loser, this.game.canMate(otherColor(loser))));
  }

  /** SDD §7.5: fires when the running side reaches −CLOCK_GRACE_MS, then re-checks. */
  private armFlagTimer(): void {
    this.clearTimer('flag');
    const clock = this.clock;
    if (!clock?.running) return;
    const due = remaining(clock, clock.running, this.deps.time.now()) + CLOCK_GRACE_MS;
    this.timers.flag = this.deps.scheduler.setTimeout(
      () => {
        this.timers.flag = undefined;
        if (this.status !== 'active' || !this.clock) return;
        const loser = flagged(this.clock, this.deps.time.now(), CLOCK_GRACE_MS);
        if (!loser) {
          this.armFlagTimer(); // the clock changed since arming: wait for the new deadline
          return;
        }
        this.finishOnTime(loser);
        this.changed();
      },
      Math.max(0, due),
    );
  }

  private finish(outcome: Outcome): void {
    this.end('finished', outcome);
  }

  private end(status: 'finished' | 'aborted', outcome: Outcome): void {
    this.status = status;
    this.outcome = outcome;
    this.endedAt = this.deps.time.now();
    if (this.clock) this.clock = stop(this.clock, this.endedAt);
    this.drawOfferBy = null;
    this.takebackOfferBy = null;
    this.dispose();
  }

  /** A8: the player to move must make their first move within FIRST_MOVE_TIMEOUT_MS. */
  private armFirstMoveTimer(): void {
    this.clearTimer('firstMove');
    const plyAtArm = this.game.ply;
    this.timers.firstMove = this.deps.scheduler.setTimeout(() => {
      this.timers.firstMove = undefined;
      // Re-validate: state may have changed since the timer was armed (SDD §7.5).
      if (this.status !== 'active' || this.game.ply !== plyAtArm) return;
      this.end('aborted', { result: null, termination: 'abort', winner: null });
      this.changed();
    }, FIRST_MOVE_TIMEOUT_MS);
  }

  private clearTimer(name: keyof Room['timers']): void {
    const handle = this.timers[name];
    if (handle !== undefined) this.deps.scheduler.clearTimeout(handle);
    this.timers[name] = undefined;
  }
}

/** Ply index (0-based) → colour that plays it. White moves first in handicap games too. */
const colorOfPly = (ply: number): Color => (ply % 2 === 0 ? 'white' : 'black');
