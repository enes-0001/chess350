// Socket.IO wiring (SDD §7.1, §7.3, §11). Each C2S event: schema → handler → ack.
// The handler resolves {room, role} from the socket's earlier room:join, calls the Room
// and acks. Broadcasting happens through RoomManager's onChange (see app.ts), so a state
// change is always sent before the ack, exactly once.
import {
  C2S,
  S2C,
  chatSendSchema,
  emptySchema,
  fail,
  gameDrawSchema,
  gameMoveSchema,
  gameRematchSchema,
  gameTakebackSchema,
  handicapStart,
  ok,
  roomCreateSchema,
  roomJoinSchema,
  type Ack,
  type Color,
  type RoomCreateResult,
  type RoomJoinResult,
} from '@chess350/core';
import type { Server, Socket } from 'socket.io';
import type { Logger } from '../infra/logger';
import type { Room } from '../rooms/room';
import type { RoomManager } from '../rooms/roomManager';
import { onCommand } from './handler';
import { RateLimiter } from './rateLimiter';

export interface SocketDeps {
  rooms: RoomManager;
  logger: Logger;
}

/** What the server remembers about a socket. Set only by room:join (invariant #11). */
interface SocketData {
  code?: string;
}

const todo = (task: string) => fail('NOT_ALLOWED', `Not implemented yet (${task})`);

export function registerSocketHandlers(io: Server, deps: SocketDeps): void {
  const { rooms, logger } = deps;

  /** SDD §7.7: chat:send is 5 messages per 10 s per socket (S5-01). */
  const chatLimit = new RateLimiter({ capacity: 5, refillPerSecond: 0.5 });

  const sendPresence = (room: Room) => io.to(room.code).emit(S2C.roomPresence, room.presence());

  io.on('connection', (socket: Socket) => {
    const data = socket.data as SocketData;
    logger.debug({ socket: socket.id }, 'socket connected');

    /** The room this socket joined, or an error ack. */
    const currentRoom = (): { room: Room } | { error: Ack<never> } => {
      const room = data.code ? rooms.get(data.code) : undefined;
      if (!room) return { error: fail('NOT_ALLOWED', 'Join a room first.') };
      return { room };
    };

    /** Room + seat colour for commands that need a seated player. */
    const seated = (): { room: Room; color: Color } | { error: Ack<never> } => {
      const r = currentRoom();
      if ('error' in r) return r;
      const color = r.room.colorOf(socket.id);
      if (!color) return { error: fail('NOT_A_PLAYER', 'Only the two players can do that.') };
      return { room: r.room, color };
    };

    const leaveCurrent = () => {
      const room = data.code ? rooms.get(data.code) : undefined;
      if (room && room.leave(socket.id)) sendPresence(room);
      if (data.code) void socket.leave(data.code);
      data.code = undefined;
    };

    onCommand(socket, C2S.roomCreate, roomCreateSchema, logger, (payload) => {
      const start = handicapStart(payload.removed ?? []);
      if (!start.ok) return fail('BAD_REQUEST', start.message);
      const { code, token, color } = rooms.create(payload, start.fen);
      logger.info({ code, color, handicap: start.fen !== null }, 'room created');
      return ok<RoomCreateResult>({ code, token, color });
    });

    onCommand(socket, C2S.roomJoin, roomJoinSchema, logger, ({ code, token }) => {
      const room = rooms.get(code);
      if (!room) {
        return rooms.isExpired(code)
          ? fail('ROOM_EXPIRED', 'This game has ended and its room was closed.')
          : fail('ROOM_NOT_FOUND', 'No game with this code. Check the code and try again.');
      }
      if (data.code !== code) leaveCurrent();

      // socket.join is synchronous for the default in-memory adapter, so it is in the room
      // before join() may broadcast the new state (invariant #4: no await here).
      void socket.join(code);
      data.code = code;
      const before = room.version;
      const result = room.join(socket.id, token);
      if (!result.ok) {
        void socket.leave(code);
        data.code = undefined;
        return result;
      }
      if (room.version === before) sendPresence(room); // a full snapshot already carries presence
      logger.info({ code, role: result.data.role }, 'room joined');
      return ok<RoomJoinResult>({ ...result.data, state: room.snapshot(true) });
    });

    onCommand(socket, C2S.roomCancel, emptySchema, logger, () => {
      const r = currentRoom();
      if ('error' in r) return r.error;
      const allowed = r.room.canCancel(r.room.colorOf(socket.id));
      if (!allowed.ok) return allowed;
      rooms.delete(r.room.code, 'cancelled');
      logger.info({ code: r.room.code }, 'room cancelled');
      return ok(undefined);
    });

    onCommand(socket, C2S.gameMove, gameMoveSchema, logger, ({ uci, ply }) => {
      const s = seated();
      return 'error' in s ? s.error : s.room.move(s.color, uci, ply);
    });

    onCommand(socket, C2S.gameResign, emptySchema, logger, () => {
      const s = seated();
      return 'error' in s ? s.error : s.room.resign(s.color);
    });

    onCommand(socket, C2S.gameAbort, emptySchema, logger, () => {
      const s = seated();
      return 'error' in s ? s.error : s.room.abort(s.color);
    });

    onCommand(socket, C2S.gameDraw, gameDrawSchema, logger, ({ action }) => {
      const s = seated();
      return 'error' in s ? s.error : s.room.draw(s.color, action);
    });

    onCommand(socket, C2S.gameRematch, gameRematchSchema, logger, ({ action }) => {
      const s = seated();
      if ('error' in s) return s.error;
      const result = s.room.rematch(s.color, action);
      if (result.ok) logger.info({ code: s.room.code, color: s.color, action }, 'rematch');
      return result;
    });

    onCommand(socket, C2S.gameTakeback, gameTakebackSchema, logger, () => todo('S5-04'));

    // S5-01 (F17): players and spectators may chat in any live status. The
    // message goes to everyone on the dedicated event; history rides the join
    // ack. Never log the text (SDD §7.8: no personal data).
    onCommand(socket, C2S.chatSend, chatSendSchema, logger, ({ text }) => {
      const r = currentRoom();
      if ('error' in r) return r.error;
      if (!chatLimit.take(socket.id)) {
        logger.info({ code: r.room.code }, 'chat rate limited');
        return fail('RATE_LIMITED', 'Slow down: at most 5 messages per 10 seconds.');
      }
      const role = r.room.colorOf(socket.id) ?? 'spectator';
      const msg = r.room.chatSend(role, text);
      io.to(r.room.code).emit(S2C.chatMessage, msg);
      logger.info({ code: r.room.code, role }, 'chat sent');
      return ok(undefined);
    });

    socket.on('disconnect', (reason) => {
      logger.debug({ socket: socket.id, reason }, 'socket disconnected');
      leaveCurrent();
    });
  });
}

/** Broadcast hooks for RoomManager (wired in app.ts). */
export function roomBroadcaster(io: () => Server) {
  return {
    onChange: (room: Room) => io().to(room.code).emit(S2C.roomState, room.snapshot()),
    onClosed: (room: Room, reason: 'expired' | 'cancelled' | 'server-restart') => {
      io().to(room.code).emit(S2C.roomClosed, { reason });
      io().in(room.code).socketsLeave(room.code);
    },
  };
}
