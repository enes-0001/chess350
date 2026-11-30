// Socket.IO client helpers (SDD §8.2, §11). Same origin as the page: in dev Vite proxies
// /socket.io to the server, in production the server serves both.
import { fail, type Ack, type C2SEvent } from '@chess350/core';
import { io, type Socket } from 'socket.io-client';

export const ACK_TIMEOUT_MS = 5000;

export function connect(): Socket {
  return io({ transports: ['websocket', 'polling'] });
}

/** Emits a command and resolves with its ack. A missing ack becomes an INTERNAL error. */
export function request<T = undefined>(
  socket: Socket,
  event: C2SEvent,
  payload: unknown,
): Promise<Ack<T>> {
  return new Promise((resolve) => {
    socket.timeout(ACK_TIMEOUT_MS).emit(event, payload, (err: Error | null, ack: Ack<T>) => {
      resolve(err ? fail('INTERNAL', 'The server did not answer. Check your connection.') : ack);
    });
  });
}

// ---- seat tokens (SDD §7.4, §8.2): localStorage, with an in-memory fallback ----

const memoryTokens = new Map<string, string>();
const tokenKey = (code: string) => `350chess:token:${code}`;

export function loadToken(code: string): string | undefined {
  try {
    return localStorage.getItem(tokenKey(code)) ?? memoryTokens.get(code);
  } catch {
    return memoryTokens.get(code);
  }
}

/** Returns false when the token could only be kept in memory (a reload will lose the seat). */
export function saveToken(code: string, token: string): boolean {
  memoryTokens.set(code, token);
  try {
    localStorage.setItem(tokenKey(code), token);
    return true;
  } catch {
    return false;
  }
}
