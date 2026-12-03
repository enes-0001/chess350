// Connects to a room and keeps OnlineState up to date (SDD §8.2).
// On EVERY connect (first time and after each reconnect) it emits room:join with the stored
// token — the single code path that binds a socket to a room (invariant #11).
import {
  C2S,
  S2C,
  type ChatMessage,
  type Presence,
  type RoomClosedReason,
  type RoomJoinResult,
  type RoomState,
  type Uci,
} from '@chess350/core';
import { useCallback, useEffect, useReducer, useRef } from 'react';
import type { Socket } from 'socket.io-client';
import { connect, loadToken, request, saveToken } from './connection';
import { initialOnlineState, onlineReducer } from './onlineStore';

export interface OnlineCommands {
  move(uci: Uci): void;
  resign(): void;
  abort(): void;
  draw(action: 'offer' | 'accept' | 'decline'): void;
  rematch(action: 'offer' | 'accept' | 'decline'): void;
  cancel(): void;
  chat(text: string): void;
}

export function useOnlineGame(code: string) {
  const [state, dispatch] = useReducer(onlineReducer, initialOnlineState);
  const socketRef = useRef<Socket | null>(null);
  const roomRef = useRef<RoomState | null>(null);
  roomRef.current = state.room;

  useEffect(() => {
    const socket = connect();
    socketRef.current = socket;
    let joinedOnce = false;

    socket.on('connect', () => {
      dispatch({ type: 'connection', connection: 'connected' });
      void request<RoomJoinResult>(socket, C2S.roomJoin, { code, token: loadToken(code) }).then(
        (ack) => {
          if (!ack.ok) {
            // After a successful join, "not found" means the server restarted (SDD §15).
            if (joinedOnce && ack.error.code === 'ROOM_NOT_FOUND') {
              dispatch({ type: 'closed', reason: 'server-restart' });
            } else {
              dispatch({ type: 'joinFailed', code: ack.error.code });
            }
            return;
          }
          joinedOnce = true;
          const { role, token, state: room } = ack.data;
          const tokenVolatile = token ? !saveToken(code, token) : undefined;
          dispatch({ type: 'joined', role, room, tokenVolatile, receivedAt: performance.now() });
        },
      );
    });
    socket.on('disconnect', () => dispatch({ type: 'connection', connection: 'reconnecting' }));
    socket.io.on('reconnect_attempt', () =>
      dispatch({ type: 'connection', connection: 'reconnecting' }),
    );
    socket.on(S2C.roomState, (room: RoomState) =>
      dispatch({ type: 'state', room, receivedAt: performance.now() }),
    );
    socket.on(S2C.roomPresence, (presence: Presence) => dispatch({ type: 'presence', presence }));
    socket.on(S2C.chatMessage, (message: ChatMessage) => dispatch({ type: 'message', message }));
    socket.on(S2C.roomClosed, ({ reason }: { reason: RoomClosedReason }) =>
      dispatch({ type: 'closed', reason }),
    );

    return () => {
      socket.removeAllListeners();
      socket.close();
      socketRef.current = null;
    };
  }, [code]);

  /** Sends a command; a rejection is shown briefly, the server snapshot stays the truth. */
  const send = useCallback((event: (typeof C2S)[keyof typeof C2S], payload: unknown) => {
    const socket = socketRef.current;
    if (!socket?.connected) {
      dispatch({ type: 'notice', message: 'Not connected. Waiting to reconnect…' });
      return;
    }
    void request(socket, event, payload).then((ack) => {
      if (ack.ok) dispatch({ type: 'settled' });
      else dispatch({ type: 'rejected', message: ack.error.message });
    });
  }, []);

  const commands: OnlineCommands = {
    move: (uci) => {
      const room = roomRef.current;
      if (!room) return;
      dispatch({ type: 'pending', uci, ply: room.ply });
      send(C2S.gameMove, { uci, ply: room.ply });
    },
    resign: () => send(C2S.gameResign, {}),
    abort: () => send(C2S.gameAbort, {}),
    draw: (action) => send(C2S.gameDraw, { action }),
    rematch: (action) => send(C2S.gameRematch, { action }),
    cancel: () => send(C2S.roomCancel, {}),
    chat: (text) => send(C2S.chatSend, { text }),
  };

  return { state, commands };
}
