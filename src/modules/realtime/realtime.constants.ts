import { Role } from '@prisma/client';
import type { RealtimeEventName } from './realtime.events';

export const REALTIME_NAMESPACE = '/realtime';

/** Event order dan alert: memuat data customer, jadi hanya OWNER dan ADMIN. */
export const ORDERS_ROOM = 'orders';

/** Event panel driver: boleh dilihat semua peran dashboard, termasuk COORDINATOR. */
export const DRIVERS_ROOM = 'drivers';

/** Pemberitahuan keamanan untuk pemilik sistem (mis. Kunci Dispatch terkunci). */
export const OWNER_ROOM = 'owner';

export type RealtimeRoom = typeof ORDERS_ROOM | typeof DRIVERS_ROOM | typeof OWNER_ROOM;

/** Event sistem untuk klien: token sudah habis, sambungkan ulang dengan access token baru. */
export const AUTH_EXPIRED_EVENT = 'auth.expired';

/** Room tujuan setiap event. Bertipe `Record`, jadi event baru tidak bisa lupa ditentukan room-nya. */
export const ROOM_OF_EVENT: Readonly<Record<RealtimeEventName, RealtimeRoom>> = {
  'order.created': ORDERS_ROOM,
  'order.updated': ORDERS_ROOM,
  'order.status_changed': ORDERS_ROOM,
  'alert.raised': ORDERS_ROOM,
  'alert.cleared': ORDERS_ROOM,
  'driver.status_changed': DRIVERS_ROOM,
  'driver.updated': DRIVERS_ROOM,
  'dispatch.round_opened': ORDERS_ROOM,
  'dispatch.interest_added': ORDERS_ROOM,
  'dispatch.assigned': ORDERS_ROOM,
  'dispatch.no_driver': ORDERS_ROOM,
  'auth.dispatch_key_locked': OWNER_ROOM,
  // Mode global hanya soal cara kerja (bukan data customer): semua peran dashboard perlu melihat banner.
  'dispatch.mode_changed': DRIVERS_ROOM,
  'bot.health': ORDERS_ROOM,
};

const ROOMS_OF_ROLE: Readonly<Record<Role, readonly RealtimeRoom[]>> = {
  OWNER: [ORDERS_ROOM, DRIVERS_ROOM, OWNER_ROOM],
  ADMIN: [ORDERS_ROOM, DRIVERS_ROOM],
  COORDINATOR: [DRIVERS_ROOM],
};

/** Room yang boleh diikuti sebuah peran; kosong berarti peran itu tidak boleh mendengarkan sama sekali. */
export function roomsOfRole(role: Role): readonly RealtimeRoom[] {
  return ROOMS_OF_ROLE[role] ?? [];
}
