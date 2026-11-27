// Owns all rooms in memory (SDD §7.1, ADR-005). Backlog: S3-01 (create), S4-04 (sweep).
import {
  FINISHED_ROOM_TTL_MS,
  INACTIVE_ROOM_TTL_MS,
  TOMBSTONE_TTL_MS,
  type Color,
  type RoomClosedReason,
  type RoomCreatePayload,
} from '@chess350/core';
import { randomInt as cryptoRandomInt } from 'node:crypto';
import { newCode } from '../infra/ids';
import type { Scheduler, TimeSource } from '../infra/time';
import { Room } from './room';

export interface RoomManagerDeps {
  time: TimeSource;
  scheduler: Scheduler;
  /** CSPRNG by default (A12). Tests inject a deterministic one. */
  randomInt?: (maxExclusive: number) => number;
  /** A room's state changed (version bumped): broadcast it. */
  onChange?: (room: Room) => void;
  /** A room was deleted: tell connected clients. */
  onClosed?: (room: Room, reason: RoomClosedReason) => void;
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  /** Deleted codes → deletion time. Late joiners get ROOM_EXPIRED; codes are never reused. */
  private readonly tombstones = new Map<string, number>();

  constructor(private readonly deps: RoomManagerDeps) {}

  get size(): number {
    return this.rooms.size;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  isExpired(code: string): boolean {
    return this.tombstones.has(code);
  }

  /**
   * Creates a room + the creator's seat. Returns code, token, resolved colour (SDD §7.4).
   * `startFen` is a handicap start position from core's `handicapStart` (S2-10), or null.
   */
  create(
    payload: RoomCreatePayload,
    startFen: string | null = null,
  ): { code: string; token: string; color: Color; room: Room } {
    const random = this.deps.randomInt ?? cryptoRandomInt;
    const color: Color =
      payload.color === 'random' ? (random(2) === 0 ? 'white' : 'black') : payload.color;
    const code = newCode((c) => this.rooms.has(c) || this.tombstones.has(c), random);
    const room = new Room(
      code,
      payload.timeControl,
      {
        time: this.deps.time,
        scheduler: this.deps.scheduler,
        onChange: (r) => this.deps.onChange?.(r),
      },
      startFen,
    );
    const token = room.createSeat(color);
    this.rooms.set(code, room);
    return { code, token, color, room };
  }

  /** Removes a room, keeps its code as a tombstone and notifies connected clients. */
  delete(code: string, reason: RoomClosedReason): void {
    const room = this.rooms.get(code);
    if (!room) return;
    room.dispose();
    this.rooms.delete(code);
    this.tombstones.set(code, this.deps.time.now());
    this.deps.onClosed?.(room, reason);
  }

  /** Every 60 s: delete finished/aborted rooms after 30 min and inactive rooms after 24 h. */
  sweep(): void {
    const now = this.deps.time.now();
    for (const room of [...this.rooms.values()]) {
      const ended = room.endedAt !== null && now - room.endedAt >= FINISHED_ROOM_TTL_MS;
      const inactive = now - room.lastActivityAt >= INACTIVE_ROOM_TTL_MS;
      if (ended || inactive) this.delete(room.code, 'expired');
    }
    for (const [code, at] of this.tombstones) {
      if (now - at >= TOMBSTONE_TTL_MS) this.tombstones.delete(code);
    }
  }
}
