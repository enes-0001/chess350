// Online game state (SDD §8.2). A pure reducer: the UI renders the latest server snapshot,
// plus at most one optimistic move of our own until its ack arrives.
import type {
  ChatMessage,
  ErrorCode,
  Presence,
  Role,
  RoomClosedReason,
  RoomState,
  Uci,
} from '@chess350/core';

export type Connection = 'connecting' | 'connected' | 'reconnecting';

export interface OnlineState {
  connection: Connection;
  role: Role | null;
  room: RoomState | null;
  /** Our move sent at `room.ply`, shown until the server answers. */
  pending: { uci: Uci; ply: number } | null;
  /** Fatal: the room cannot be joined (not found, expired, full). */
  joinError: ErrorCode | null;
  closed: RoomClosedReason | null;
  /** Short-lived message after a rejected command. */
  notice: string | null;
  /** The seat token could only be kept in memory (no localStorage). */
  tokenVolatile: boolean;
  /** performance.now() when `room` last arrived; clocks count down from here (SDD §8.4). */
  receivedAt: number;
  /** Chat history: full list from the join ack, then live chat:message appends. */
  chat: ChatMessage[];
}

export type OnlineAction =
  | { type: 'connection'; connection: Connection }
  | { type: 'joined'; role: Role; room: RoomState; tokenVolatile?: boolean; receivedAt?: number }
  | { type: 'joinFailed'; code: ErrorCode }
  | { type: 'state'; room: RoomState; receivedAt?: number }
  | { type: 'presence'; presence: Presence }
  | { type: 'closed'; reason: RoomClosedReason }
  | { type: 'pending'; uci: Uci; ply: number }
  | { type: 'rejected'; message: string }
  | { type: 'settled' }
  | { type: 'notice'; message: string | null }
  | { type: 'message'; message: ChatMessage };

export const initialOnlineState: OnlineState = {
  connection: 'connecting',
  role: null,
  room: null,
  pending: null,
  joinError: null,
  closed: null,
  notice: null,
  tokenVolatile: false,
  receivedAt: 0,
  chat: [],
};

/** Union of known messages and a new batch, ordered and capped (mirrors the server ring). */
function mergeChat(known: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const ids = new Set(known.map((m) => m.id));
  const merged = [...known];
  for (const m of incoming) {
    if (!ids.has(m.id)) {
      ids.add(m.id);
      merged.push(m);
    }
  }
  merged.sort((a, b) => a.id - b.id);
  return merged.slice(-100);
}

/** Drops the optimistic move once the server state has moved past it. */
function withRoom(state: OnlineState, room: RoomState, receivedAt = 0): OnlineState {
  if (room === state.room) return state;
  const pending = state.pending && room.ply === state.pending.ply ? state.pending : null;
  return { ...state, room, pending, receivedAt };
}

export function onlineReducer(state: OnlineState, action: OnlineAction): OnlineState {
  switch (action.type) {
    case 'connection':
      return { ...state, connection: action.connection };
    case 'joined': {
      // The ack may arrive after a broadcast of the same version: keep the newest.
      const room = state.room && state.room.v > action.room.v ? state.room : action.room;
      return {
        ...withRoom(state, room, action.receivedAt),
        role: action.role,
        joinError: null,
        tokenVolatile: action.tokenVolatile ?? state.tokenVolatile,
        // History from the ack, merged with anything already received live.
        chat: mergeChat(state.chat, action.room.chat ?? []),
      };
    }
    case 'joinFailed':
      return { ...state, joinError: action.code };
    case 'state':
      // Stale snapshots are ignored (invariant #6).
      if (state.room && action.room.v <= state.room.v) return state;
      return withRoom(state, action.room, action.receivedAt);
    case 'presence':
      return state.room ? { ...state, room: { ...state.room, presence: action.presence } } : state;
    case 'message':
      return { ...state, chat: mergeChat(state.chat, [action.message]) };
    case 'closed':
      return { ...state, closed: action.reason, pending: null };
    case 'pending':
      return { ...state, pending: { uci: action.uci, ply: action.ply }, notice: null };
    case 'rejected':
      return { ...state, pending: null, notice: action.message };
    case 'settled':
      return { ...state, pending: null };
    case 'notice':
      return { ...state, notice: action.message };
  }
}
