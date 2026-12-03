import type { RoomState } from '@chess350/core';
import { describe, expect, it } from 'vitest';
import { initialOnlineState, onlineReducer, type OnlineState } from './onlineStore';

const room = (v: number, ply = 0): RoomState => ({
  v,
  code: 'K7X2QP',
  status: 'active',
  timeControl: null,
  startFen: null,
  fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  moves: [],
  turn: ply % 2 === 0 ? 'white' : 'black',
  ply,
  inCheck: false,
  lastMove: null,
  clock: null,
  presence: { white: true, black: true, spectators: 0 },
  seatsTaken: { white: true, black: true },
  drawOfferBy: null,
  takebackOfferBy: null,
  rematchOfferBy: null,
  outcome: null,
  endedAt: null,
});

const joined = (v: number): OnlineState =>
  onlineReducer(initialOnlineState, { type: 'joined', role: 'white', room: room(v) });

describe('onlineReducer (SDD §8.2)', () => {
  it('ignores stale snapshots (v ≤ current)', () => {
    const s = onlineReducer(joined(3), { type: 'state', room: room(2) });
    expect(s.room?.v).toBe(3);
    expect(onlineReducer(s, { type: 'state', room: room(4) }).room?.v).toBe(4);
  });

  it('a join ack older than an already received broadcast does not roll back', () => {
    const s = onlineReducer(initialOnlineState, { type: 'state', room: room(5) });
    const after = onlineReducer(s, { type: 'joined', role: 'black', room: room(4) });
    expect(after.room?.v).toBe(5);
    expect(after.role).toBe('black');
  });

  it('keeps the optimistic move until the server moves past it; a rejection clears it', () => {
    let s = onlineReducer(joined(1), { type: 'pending', uci: 'e2e4', ply: 0 });
    expect(s.pending).toEqual({ uci: 'e2e4', ply: 0 });
    s = onlineReducer(s, { type: 'state', room: room(2, 1) });
    expect(s.pending).toBeNull();

    s = onlineReducer(s, { type: 'pending', uci: 'e7e5', ply: 1 });
    s = onlineReducer(s, { type: 'rejected', message: 'It is not your turn.' });
    expect(s.pending).toBeNull();
    expect(s.notice).toBe('It is not your turn.');
  });

  it('remembers when the current snapshot arrived (clock interpolation, SDD §8.4)', () => {
    let s = onlineReducer(initialOnlineState, {
      type: 'joined',
      role: 'white',
      room: room(1),
      receivedAt: 100,
    });
    expect(s.receivedAt).toBe(100);
    s = onlineReducer(s, { type: 'state', room: room(1), receivedAt: 200 }); // stale: ignored
    expect(s.receivedAt).toBe(100);
    s = onlineReducer(s, { type: 'state', room: room(2), receivedAt: 300 });
    expect(s.receivedAt).toBe(300);
    s = onlineReducer(s, { type: 'joined', role: 'white', room: room(1), receivedAt: 400 }); // older ack
    expect(s.receivedAt).toBe(300);
  });

  it('presence updates merge into the snapshot without a version change', () => {
    const s = onlineReducer(joined(2), {
      type: 'presence',
      presence: { white: true, black: false, spectators: 2 },
    });
    expect(s.room).toMatchObject({ v: 2, presence: { black: false, spectators: 2 } });
  });

  it('chat: history comes with the join ack, live messages append, snapshots keep them', () => {
    const history = [
      { id: 0, from: 'white', text: 'gl hf', at: 1000 },
      { id: 1, from: 'spectator', text: '<b>ooh</b>', at: 2000 },
    ] as const;
    let s = onlineReducer(initialOnlineState, {
      type: 'joined',
      role: 'white',
      room: { ...room(1), chat: [...history] },
    });
    expect(s.chat).toEqual(history);

    // Live message appends; a duplicate delivery does not double it.
    const live = { id: 2, from: 'black', text: 'you too', at: 3000 } as const;
    s = onlineReducer(s, { type: 'message', message: { ...live } });
    s = onlineReducer(s, { type: 'message', message: { ...live } });
    expect(s.chat.map((m) => m.id)).toEqual([0, 1, 2]);

    // Snapshots carry no chat but must not wipe it.
    s = onlineReducer(s, { type: 'state', room: room(2) });
    expect(s.chat.map((m) => m.id)).toEqual([0, 1, 2]);

    // Rejoin merges history with anything already received live.
    s = onlineReducer(s, {
      type: 'joined',
      role: 'white',
      room: { ...room(3), chat: [{ id: 0, from: 'white', text: 'gl hf', at: 1000 }] },
    });
    expect(s.chat.map((m) => m.id)).toEqual([0, 1, 2]);
  });
});
