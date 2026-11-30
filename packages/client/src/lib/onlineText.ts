// User-facing texts for online play (SDD §11.6, §15: clear messages for F11).
import type { ErrorCode, Presence, Role, RoomClosedReason } from '@chess350/core';

export function joinErrorText(code: ErrorCode): string {
  switch (code) {
    case 'ROOM_NOT_FOUND':
      return 'There is no game with this code. Check the code and try again.';
    case 'ROOM_EXPIRED':
      return 'This game is over and its room has been closed.';
    case 'ROOM_FULL':
      return 'This game is full. No more spectators can join.';
    case 'RATE_LIMITED':
      return 'Too many attempts. Wait a minute and try again.';
    default:
      return 'Could not join this game. Try again in a moment.';
  }
}

export function closedText(reason: RoomClosedReason): string {
  switch (reason) {
    case 'cancelled':
      return 'The creator cancelled this game.';
    case 'expired':
      return 'This room has been closed. Games stay open for 30 minutes after they end.';
    case 'server-restart':
      return 'The server restarted and this game was lost. Sorry!';
  }
}

export function roleText(role: Role): string {
  return role === 'spectator' ? 'You are watching this game.' : `You play ${role}.`;
}

export function presenceLabel(presence: Presence, color: 'white' | 'black'): string {
  return presence[color] ? 'online' : 'offline';
}
