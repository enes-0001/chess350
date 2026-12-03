// Room / RoomManager unit tests (SDD §16.2). Time is FakeTime: no real waiting.
import {
  CHAT_HISTORY,
  CLOCK_GRACE_MS,
  FINISHED_ROOM_TTL_MS,
  FIRST_MOVE_TIMEOUT_MS,
  INACTIVE_ROOM_TTL_MS,
  MAX_SPECTATORS,
  handicapFen,
  type Ack,
} from '@chess350/core';
import { describe, expect, it } from 'vitest';
import { FakeTime } from '../infra/time';
import type { Room } from './room';
import { RoomManager } from './roomManager';

function setup(opts: { color?: 'white' | 'black' | 'random'; random?: number } = {}) {
  const time = new FakeTime();
  const changes: number[] = [];
  const closed: string[] = [];
  let calls = 0;
  const manager = new RoomManager({
    time,
    scheduler: time,
    // Deterministic: fixed value when given, otherwise a counter (so codes differ).
    randomInt: (n) => (opts.random ?? calls++) % n,
    onChange: (r) => changes.push(r.version),
    onClosed: (r, reason) => closed.push(`${r.code}:${reason}`),
  });
  const created = manager.create({ color: opts.color ?? 'white', timeControl: null });
  return { time, manager, changes, closed, ...created };
}

/** Creator joins with their token, a second socket takes the other seat. */
function started() {
  const s = setup();
  s.room.join('creator', s.token);
  const joined = s.room.join('guest');
  return { ...s, guestToken: joined.ok ? joined.data.token : undefined };
}

const okData = <T>(a: Ack<T>): T => {
  if (!a.ok) throw new Error(`expected ok, got ${a.error.code}`);
  return a.data;
};

function play(room: Room, moves: string) {
  for (const uci of moves.split(' ')) {
    const turn = room.game.turn;
    expect(room.move(turn, uci, room.game.ply)).toEqual({ ok: true, data: undefined });
  }
}

describe('Room / RoomManager', () => {
  it('T-M1: seat assignment — creator colour, random resolved, 2nd joiner gets other seat, 3rd spectator, cap → ROOM_FULL', () => {
    const black = setup({ color: 'black' });
    expect(black.color).toBe('black');
    expect(okData(black.room.join('a', black.token)).role).toBe('black');
    expect(black.room.status).toBe('waiting');

    const second = okData(black.room.join('b'));
    expect(second.role).toBe('white');
    expect(second.token).toEqual(expect.any(String));
    expect(black.room.status).toBe('active');

    expect(okData(black.room.join('c')).role).toBe('spectator');
    for (let i = 1; i < MAX_SPECTATORS; i++) black.room.join(`spec${i}`);
    expect(black.room.join('one-too-many')).toMatchObject({
      ok: false,
      error: { code: 'ROOM_FULL' },
    });

    expect(setup({ color: 'random', random: 0 }).color).toBe('white');
    expect(setup({ color: 'random', random: 1 }).color).toBe('black');
  });

  it('T-M2: token resumes the seat; a wrong token does not', () => {
    const s = started();
    expect(okData(s.room.join('creator-tab-2', s.token)).role).toBe('white');
    expect(okData(s.room.join('guest-reload', s.guestToken)).role).toBe('black');
    const stranger = okData(s.room.join('stranger', 'not-the-token'));
    expect(stranger).toEqual({ role: 'spectator' });
    // No token is ever exposed in the public snapshot (invariant #8).
    expect(JSON.stringify(s.room.snapshot(true))).not.toContain(s.token);
  });

  it('T-M3: two joins at the same moment — only one gets the seat', () => {
    const s = setup();
    s.room.join('creator', s.token);
    const roles = [okData(s.room.join('x')).role, okData(s.room.join('y')).role];
    expect(roles.sort()).toEqual(['black', 'spectator']);
  });

  it('T-M4: NOT_YOUR_TURN / STALE_PLY / duplicate (seat, ply, uci) is acked ok without re-applying', () => {
    const s = started();
    expect(s.room.move('black', 'e7e5', 0)).toMatchObject({ error: { code: 'NOT_YOUR_TURN' } });
    expect(s.room.move('white', 'e2e4', 3)).toMatchObject({ error: { code: 'STALE_PLY' } });
    expect(s.room.move('white', 'e2e5', 0)).toMatchObject({ error: { code: 'ILLEGAL_MOVE' } });

    expect(s.room.move('white', 'e2e4', 0).ok).toBe(true);
    const v = s.room.version;
    expect(s.room.move('white', 'e2e4', 0).ok).toBe(true); // retry
    expect(s.room.game.ply).toBe(1);
    expect(s.room.version).toBe(v);
  });

  it('T-M5: abort only before ply 2; first-move timeout (30 s) aborts', () => {
    const s = started();
    play(s.room, 'e2e4');
    expect(s.room.abort('black').ok).toBe(true);
    expect(s.room.status).toBe('aborted');
    expect(s.room.outcome).toEqual({ result: null, termination: 'abort', winner: null });

    const late = started();
    play(late.room, 'e2e4 e7e5');
    expect(late.room.abort('white')).toMatchObject({ error: { code: 'NOT_ALLOWED' } });

    const idle = started();
    idle.time.advance(FIRST_MOVE_TIMEOUT_MS - 1);
    expect(idle.room.status).toBe('active');
    play(idle.room, 'd2d4'); // white moved in time → now black has 30 s
    idle.time.advance(FIRST_MOVE_TIMEOUT_MS);
    expect(idle.room.status).toBe('aborted');

    const fine = started();
    play(fine.room, 'e2e4 e7e5');
    fine.time.advance(FIRST_MOVE_TIMEOUT_MS * 10);
    expect(fine.room.status).toBe('active');
  });

  it('T-M6: resign', () => {
    const s = started();
    expect(s.room.resign('white')).toMatchObject({ error: { code: 'NOT_ALLOWED' } }); // abort instead
    play(s.room, 'e2e4 e7e5');
    expect(s.room.resign('black').ok).toBe(true);
    expect(s.room.outcome).toEqual({ result: '1-0', termination: 'resign', winner: 'white' });
    expect(s.room.resign('white')).toMatchObject({ error: { code: 'GAME_OVER' } });
    expect(s.room.move('white', 'd2d4', 2)).toMatchObject({ error: { code: 'GAME_OVER' } });
  });

  it('T-P7 (unit): chatSend tags, orders and caps history; allowed after the game', () => {
    const s = started();
    const m1 = s.room.chatSend('white', 'gl hf');
    expect(m1).toMatchObject({ id: 0, from: 'white', text: 'gl hf' });
    expect(m1.at).toBe(s.time.now());
    s.room.chatSend('spectator', '<b>ooh</b>');
    expect(s.room.chat.map((m) => m.id)).toEqual([0, 1]);

    for (let i = 0; i < CHAT_HISTORY + 5; i++) s.room.chatSend('black', `m${i}`);
    expect(s.room.chat).toHaveLength(CHAT_HISTORY);
    expect(s.room.chat[0]).toMatchObject({ id: 7, text: 'm5' });
    expect(s.room.chat.at(-1)).toMatchObject({ id: CHAT_HISTORY + 6 });

    play(s.room, 'e2e4 e7e5');
    expect(s.room.resign('black').ok).toBe(true);
    s.room.chatSend('white', 'gg');
    expect(s.room.chat.at(-1)).toMatchObject({ from: 'white', text: 'gg' });
  });

  it('T-M7: draw offer / accept / decline; a move declines; one offer per own move', () => {
    const s = started();
    expect(s.room.draw('black', 'accept')).toMatchObject({ error: { code: 'NOT_ALLOWED' } });
    expect(s.room.draw('white', 'offer').ok).toBe(true);
    expect(s.room.draw('white', 'accept')).toMatchObject({ error: { code: 'NOT_ALLOWED' } });
    expect(s.room.draw('black', 'decline').ok).toBe(true);
    expect(s.room.drawOfferBy).toBeNull();
    expect(s.room.draw('white', 'offer')).toMatchObject({ error: { code: 'NOT_ALLOWED' } }); // once per move

    play(s.room, 'e2e4'); // white moved → may offer again
    expect(s.room.draw('white', 'offer').ok).toBe(true);
    play(s.room, 'e7e5'); // black moved instead of answering → declined
    expect(s.room.drawOfferBy).toBeNull();

    expect(s.room.draw('black', 'offer').ok).toBe(true);
    expect(s.room.draw('white', 'accept').ok).toBe(true);
    expect(s.room.outcome).toEqual({ result: '1/2-1/2', termination: 'agreement', winner: null });
  });

  it('rematch: offer needs a finished game; accept restarts it; decline clears', () => {
    const s = started();
    expect(s.room.rematch('white', 'offer')).toMatchObject({ error: { code: 'NOT_ALLOWED' } });

    play(s.room, 'e2e4 e7e5');
    expect(s.room.resign('black').ok).toBe(true);
    expect(s.room.status).toBe('finished');

    expect(s.room.rematch('white', 'offer')).toEqual({ ok: true, data: undefined });
    expect(s.room.rematchOfferBy).toBe('white');
    // Accepting your own offer is not a rematch.
    expect(s.room.rematch('white', 'accept')).toMatchObject({ error: { code: 'NOT_ALLOWED' } });
    const vBefore = s.room.version;
    expect(s.room.rematch('black', 'accept')).toEqual({ ok: true, data: undefined });
    expect(s.room.version).toBeGreaterThan(vBefore);

    // Fresh game, same seats and colours.
    expect(s.room.status).toBe('active');
    expect(s.room.game.ply).toBe(0);
    expect(s.room.outcome).toBeNull();
    expect(s.room.rematchOfferBy).toBeNull();
    expect(s.room.colorOf('creator')).toBe('white');
    expect(s.room.colorOf('guest')).toBe('black');

    // Decline (or withdraw) clears a pending offer.
    play(s.room, 'e2e4 e7e5');
    expect(s.room.resign('black').ok).toBe(true);
    expect(s.room.rematch('black', 'offer').ok).toBe(true);
    expect(s.room.rematch('black', 'decline').ok).toBe(true);
    expect(s.room.rematchOfferBy).toBeNull();
    expect(s.room.rematch('white', 'decline')).toMatchObject({ error: { code: 'NOT_ALLOWED' } });
  });

  it('rematch: clocks restart and the first-move timer is re-armed', () => {
    const time = new FakeTime();
    const manager = new RoomManager({
      time,
      scheduler: time,
      onChange: () => undefined,
      onClosed: () => undefined,
    });
    const created = manager.create({
      color: 'white',
      timeControl: { initialMs: 60_000, incrementMs: 1000 },
    });
    const { room, token } = created;
    room.join('creator', token);
    room.join('guest');
    play(room, 'e2e4 e7e5');
    room.move('white', 'd2d4', 2);
    expect(room.clock?.running).toBe('black');
    expect(room.rematch('white', 'offer')).toMatchObject({ error: { code: 'NOT_ALLOWED' } });
    play(room, 'g8f6');
    room.resign('black');
    expect(room.rematch('white', 'offer').ok).toBe(true);
    expect(room.rematch('black', 'accept').ok).toBe(true);
    expect(room.clock?.whiteMs).toBe(60_000);
    expect(room.clock?.blackMs).toBe(60_000);
    expect(room.clock?.running).toBeNull();
    expect(room.status).toBe('active');
  });

  it.todo('T-M8: abandon after 60 s; reconnect at 59 s cancels it; both disconnected → no result');

  it('T-M9: sweep deletes finished rooms after 30 min and inactive rooms after 24 h', () => {
    const s = started();
    play(s.room, 'f2f3 e7e5 g2g4 d8h4'); // fool's mate
    expect(s.room.status).toBe('finished');
    const other = s.manager.create({ color: 'white', timeControl: null });

    s.time.advance(FINISHED_ROOM_TTL_MS - 1);
    s.manager.sweep();
    expect(s.manager.get(s.code)).toBeDefined();
    s.time.advance(1);
    s.manager.sweep();
    expect(s.manager.get(s.code)).toBeUndefined();
    expect(s.manager.isExpired(s.code)).toBe(true);
    expect(s.closed).toEqual([`${s.code}:expired`]);

    expect(s.manager.get(other.code)).toBeDefined();
    s.time.advance(INACTIVE_ROOM_TTL_MS);
    s.manager.sweep();
    expect(s.manager.get(other.code)).toBeUndefined();
  });

  it('T-M10: version increments on every change and only then', () => {
    const s = started();
    expect(s.room.version).toBe(1); // second player joined → active
    expect(s.changes).toEqual([1]);

    s.room.join('spectator'); // presence only
    s.room.move('black', 'e7e5', 0); // rejected
    expect(s.room.version).toBe(1);

    play(s.room, 'e2e4');
    s.room.draw('black', 'offer');
    expect(s.changes).toEqual([1, 2, 3]);
    expect(s.room.snapshot().v).toBe(3);
  });

  it('a game ending by the rules finishes the room (checkmate)', () => {
    const s = started();
    play(s.room, 'e2e4 e7e5 f1c4 b8c6 d1h5 g8f6 h5f7');
    expect(s.room.snapshot()).toMatchObject({
      status: 'finished',
      outcome: { result: '1-0', termination: 'checkmate', winner: 'white' },
      ply: 7,
      lastMove: { from: 'h5', to: 'f7' },
    });
  });

  it('cancel: only the creator, only while waiting', () => {
    const s = setup();
    s.room.join('creator', s.token);
    expect(s.room.canCancel(null)).toMatchObject({ error: { code: 'NOT_ALLOWED' } });
    expect(s.room.canCancel('white').ok).toBe(true);
    s.room.join('guest');
    expect(s.room.canCancel('white')).toMatchObject({ error: { code: 'NOT_ALLOWED' } });
  });

  it('T-H7: a handicap room starts from its FEN, white moves first, the snapshot carries it', () => {
    const time = new FakeTime();
    const manager = new RoomManager({ time, scheduler: time, randomInt: () => 0 });
    const odds = handicapFen(['d1']);
    if (!odds.ok) throw new Error('bad setup');
    const { room, token } = manager.create({ color: 'white', timeControl: null }, odds.fen);
    room.join('creator', token);
    room.join('guest');
    expect(room.snapshot()).toMatchObject({ startFen: odds.fen, fen: odds.fen, turn: 'white' });
    play(room, 'e2e4 e7e5');
    // White has no queen: the scholar's-mate queen move is illegal.
    expect(room.move('white', 'd1h5', 2)).toMatchObject({ error: { code: 'ILLEGAL_MOVE' } });
    expect(room.snapshot().startFen).toBe(odds.fen);
    expect(started().room.snapshot().startFen).toBeNull();
  });
});

/** A started 5+3 game: creator white, guest black. */
function timedGame(fen?: string) {
  const time = new FakeTime();
  const changes: number[] = [];
  const manager = new RoomManager({
    time,
    scheduler: time,
    randomInt: () => 0,
    onChange: (r) => changes.push(r.version),
  });
  const tc = { initialMs: 300_000, incrementMs: 3000 };
  const { room, token } = manager.create({ color: 'white', timeControl: tc }, fen ?? null);
  room.join('creator', token);
  room.join('guest');
  return { time, room, changes };
}

describe('Room clocks (S4-02, F16)', () => {
  it('clocks start after ply 2, deduct elapsed time and add the increment', () => {
    const { time, room } = timedGame();
    expect(room.snapshot().clock).toEqual({ whiteMs: 300_000, blackMs: 300_000, running: null });
    time.advance(10_000);
    play(room, 'e2e4');
    time.advance(10_000);
    play(room, 'e7e5');
    expect(room.snapshot().clock).toEqual({ whiteMs: 300_000, blackMs: 300_000, running: 'white' });

    time.advance(4000);
    expect(room.snapshot().clock?.whiteMs).toBe(296_000); // computed at send time (§9 rule 6)
    play(room, 'g1f3');
    expect(room.snapshot().clock).toEqual({ whiteMs: 299_000, blackMs: 300_000, running: 'black' });
  });

  it('the flag timer ends the game on time; clocks freeze', () => {
    const { time, room, changes } = timedGame();
    play(room, 'e2e4 e7e5');
    const before = changes.length;
    time.advance(300_000 + CLOCK_GRACE_MS - 1);
    expect(room.status).toBe('active');
    time.advance(1);
    expect(room.snapshot()).toMatchObject({
      status: 'finished',
      outcome: { result: '0-1', termination: 'timeout', winner: 'black' },
      clock: { whiteMs: 0, blackMs: 300_000, running: null },
    });
    expect(changes.length).toBe(before + 1);
    expect(time.pending).toBe(0);
  });

  it('a move arriving after the flag loses on time instead of being played', () => {
    const { time, room } = timedGame();
    play(room, 'e2e4 e7e5');
    // Simulate the move racing the flag timer: cancel the timer, then let time pass.
    time.clearTimeout(room.timers.flag);
    time.advance(300_000 + CLOCK_GRACE_MS);
    expect(room.status).toBe('active');
    expect(room.move('white', 'g1f3', 2)).toMatchObject({ error: { code: 'GAME_OVER' } });
    expect(room.snapshot()).toMatchObject({ ply: 2, outcome: { termination: 'timeout' } });
  });

  it('a move inside the grace period counts, but without increment', () => {
    const { time, room } = timedGame();
    play(room, 'e2e4 e7e5');
    time.advance(300_000 + 100);
    play(room, 'g1f3');
    expect(room.snapshot().clock).toMatchObject({ whiteMs: 0, running: 'black' });
  });

  it('T-C5: flag against a side that cannot mate is a draw', () => {
    // Black: king + knight only. White flags → black cannot mate → draw.
    const { time, room } = timedGame('4k3/8/8/8/8/8/3n4/R3K3 w - - 0 1');
    play(room, 'a1a2 d2b3');
    time.advance(300_000 + CLOCK_GRACE_MS);
    expect(room.snapshot().outcome).toEqual({
      result: '1/2-1/2',
      termination: 'timeout-vs-insufficient',
      winner: null,
    });
  });

  it('resign stops the clock and its timer', () => {
    const { time, room } = timedGame();
    play(room, 'e2e4 e7e5');
    time.advance(5000);
    room.resign('white');
    expect(room.snapshot().clock).toEqual({ whiteMs: 295_000, blackMs: 300_000, running: null });
    expect(time.pending).toBe(0);
  });
});
