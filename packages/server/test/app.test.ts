// Integration tests: a real server on a random port + real socket.io clients (SDD §16.1).
import {
  C2S,
  S2C,
  type Ack,
  type RoomCreateResult,
  type RoomJoinResult,
  type RoomState,
} from '@chess350/core';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type App } from '../src/app';
import { createLogger } from '../src/infra/logger';

const ALLOWED = 'http://localhost:5173';

let app: App;
let url: string;
const sockets: Socket[] = [];

function client(origin?: string): Socket {
  const s = connect(url, {
    transports: ['websocket'],
    reconnection: false,
    extraHeaders: origin ? { origin } : {},
  });
  sockets.push(s);
  return s;
}

const connected = (s: Socket) =>
  new Promise<'connected' | 'rejected'>((resolve) => {
    s.on('connect', () => resolve('connected'));
    s.on('connect_error', () => resolve('rejected'));
  });

const emit = <T>(s: Socket, event: string, payload: unknown) =>
  new Promise<Ack<T>>((resolve) => s.emit(event, payload, resolve));

beforeEach(async () => {
  app = createApp({
    config: { port: 0, allowedOrigins: [ALLOWED], logLevel: 'silent', clientDist: null },
    logger: createLogger('silent'),
  });
  const port = await app.listen(0);
  url = `http://localhost:${port}`;
});

afterEach(async () => {
  sockets.splice(0).forEach((s) => s.close());
  await app.close();
});

/** Creator (white) and a second player (black), both joined; game is active. */
async function startGame() {
  const a = client(ALLOWED);
  const b = client(ALLOWED);
  await Promise.all([connected(a), connected(b)]);
  const created = await emit<RoomCreateResult>(a, C2S.roomCreate, {
    color: 'white',
    timeControl: null,
  });
  if (!created.ok) throw new Error('create failed');
  const { code, token } = created.data;
  expect(await emit(a, C2S.roomJoin, { code, token })).toMatchObject({
    ok: true,
    data: { role: 'white', state: { status: 'waiting' } },
  });
  const joinB = await emit<RoomJoinResult>(b, C2S.roomJoin, { code });
  if (!joinB.ok || !joinB.data.token) throw new Error('second join failed');
  expect(joinB.data).toMatchObject({ role: 'black', state: { status: 'active' } });
  return { a, b, code, tokenB: joinB.data.token };
}

function collectStates(s: Socket): RoomState[] {
  const seen: RoomState[] = [];
  s.on(S2C.roomState, (st: RoomState) => seen.push(st));
  return seen;
}

async function waitFor(cond: () => boolean, ms = 2000) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('server smoke', () => {
  it('GET /healthz reports ok', async () => {
    const res = await fetch(`${url}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, rooms: 0 });
  });

  it('T-P6: rejects sockets from a foreign origin, accepts the allowed one', async () => {
    expect(await connected(client('https://evil.example'))).toBe('rejected');
    expect(await connected(client(ALLOWED))).toBe('connected');
  });

  it('T-P1: invalid payloads are answered with BAD_REQUEST, not a crash', async () => {
    const s = client(ALLOWED);
    await connected(s);
    const ack = await emit(s, C2S.gameMove, { uci: 'not-a-move', ply: 0 });
    expect(ack).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    const ack2 = await emit(s, C2S.roomJoin, { code: '???' });
    expect(ack2).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
  });

  it('T-P2: unknown room → ROOM_NOT_FOUND; commands before joining are refused', async () => {
    const s = client(ALLOWED);
    await connected(s);
    expect(await emit(s, C2S.roomJoin, { code: 'K7X2QP' })).toMatchObject({
      ok: false,
      error: { code: 'ROOM_NOT_FOUND' },
    });
    expect(await emit(s, C2S.gameMove, { uci: 'e2e4', ply: 0 })).toMatchObject({ ok: false });
  });

  it('T-P3: full game over sockets ends in mate; both clients get identical final snapshots', async () => {
    const { a, b, code } = await startGame();
    const seenA = collectStates(a);
    const seenB = collectStates(b);

    const moves = ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7'];
    for (const [ply, uci] of moves.entries()) {
      const mover = ply % 2 === 0 ? a : b;
      expect(await emit(mover, C2S.gameMove, { uci, ply })).toEqual({ ok: true, data: undefined });
    }
    await waitFor(() => seenA.at(-1)?.status === 'finished' && seenB.at(-1)?.status === 'finished');
    expect(seenA.at(-1)).toEqual(seenB.at(-1));
    expect(seenA.at(-1)).toMatchObject({
      code,
      ply: 7,
      outcome: { result: '1-0', termination: 'checkmate', winner: 'white' },
    });
    // Versions only go up (invariant #6).
    const versions = seenA.map((st) => st.v);
    expect([...versions].sort((x, y) => x - y)).toEqual(versions);
  });

  it('T-P4: disconnect + reconnect resumes with the same state', async () => {
    const { a, b, code, tokenB } = await startGame();
    await emit(a, C2S.gameMove, { uci: 'e2e4', ply: 0 });
    b.close();

    const b2 = client(ALLOWED);
    await connected(b2);
    const rejoin = await emit<RoomJoinResult>(b2, C2S.roomJoin, { code, token: tokenB });
    expect(rejoin).toMatchObject({ ok: true, data: { role: 'black', state: { ply: 1 } } });
    expect(rejoin.ok && rejoin.data.token).toBeFalsy(); // existing seat: no new token
    expect(await emit(b2, C2S.gameMove, { uci: 'e7e5', ply: 1 })).toMatchObject({ ok: true });
  });

  it('cancel while waiting closes the room for everyone; the code then reports ROOM_EXPIRED', async () => {
    const a = client(ALLOWED);
    await connected(a);
    const created = await emit<RoomCreateResult>(a, C2S.roomCreate, {
      color: 'white',
      timeControl: null,
    });
    if (!created.ok) throw new Error('create failed');
    const { code, token } = created.data;
    await emit(a, C2S.roomJoin, { code, token });
    const closed = new Promise((resolve) => a.once(S2C.roomClosed, resolve));
    expect(await emit(a, C2S.roomCancel, {})).toMatchObject({ ok: true });
    expect(await closed).toEqual({ reason: 'cancelled' });

    const late = client(ALLOWED);
    await connected(late);
    expect(await emit(late, C2S.roomJoin, { code })).toMatchObject({
      ok: false,
      error: { code: 'ROOM_EXPIRED' },
    });
  });

  it('timed games: room:create with a time control; snapshots carry the clock (S4-02)', async () => {
    const a = client(ALLOWED);
    await connected(a);
    const created = await emit<RoomCreateResult>(a, C2S.roomCreate, {
      color: 'white',
      timeControl: { initialMs: 180_000, incrementMs: 2000 },
    });
    if (!created.ok) throw new Error('create failed');
    const join = await emit<RoomJoinResult>(a, C2S.roomJoin, {
      code: created.data.code,
      token: created.data.token,
    });
    expect(join).toMatchObject({
      ok: true,
      data: {
        state: {
          timeControl: { initialMs: 180_000, incrementMs: 2000 },
          clock: { whiteMs: 180_000, blackMs: 180_000, running: null },
        },
      },
    });
  });

  it('T-H8: room:create with removed squares starts a handicap game; bad setups are refused', async () => {
    const a = client(ALLOWED);
    await connected(a);
    const created = await emit<RoomCreateResult>(a, C2S.roomCreate, {
      color: 'black',
      timeControl: null,
      removed: ['d1'],
    });
    if (!created.ok) throw new Error('create failed');
    const join = await emit<RoomJoinResult>(a, C2S.roomJoin, {
      code: created.data.code,
      token: created.data.token,
    });
    expect(join).toMatchObject({
      ok: true,
      data: { state: { startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNB1KBNR w KQkq - 0 1' } },
    });

    for (const removed of [['e1'], ['e4']]) {
      expect(
        await emit(a, C2S.roomCreate, { color: 'white', timeControl: null, removed }),
      ).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    }
  });

  it.todo('T-P5: rate limits trigger');
  it.todo('T-P7: chat sanitisation');
});
