import { DriverAccountStatus, DriverWorkStatus, OrderStatus } from '@prisma/client';
import { OrderAlertType } from '../orders/order-alert.rules';
import { OrderCard } from '../orders/dto/orders.dto';

export interface OrderStatusChangedPayload {
  orderId: string;
  from: OrderStatus;
  to: OrderStatus;
  actor: { id: string; name: string } | null;
}

export interface AlertPayload {
  type: OrderAlertType;
  orderId: string;
  message: string;
}

export interface DriverStatusChangedPayload {
  driverId: string;
  workStatus: DriverWorkStatus;
  zoneId: string | null;
  readySince: string | null;
  lastActivityAt: string | null;
}

/** Profil atau status akun driver berubah; panel memuat ulang baris driver ini. */
export interface DriverUpdatedPayload {
  driverId: string;
  accountStatus: DriverAccountStatus;
}

export interface DispatchRoundOpenedPayload {
  orderId: string;
  roundId: string;
  closesAt: string;
  /** 1 = ronde pertama, 2 = ronde ulang. */
  attempt: number;
}

export interface DispatchInterestPayload {
  roundId: string;
  driverId: string;
  count: number;
}

export interface DispatchAssignedPayload {
  orderId: string;
  driverId: string;
  decidedBy: 'BOT' | 'ADMIN';
}

export interface DispatchNoDriverPayload {
  orderId: string;
}

/** Kunci Dispatch seseorang terkunci karena PIN salah berulang (FR-AUTH-08); hanya untuk OWNER. */
export interface DispatchKeyLockedPayload {
  userId: string;
  username: string;
  lockedUntil: string;
}

/** Mode dispatch global berubah (FR-DSP-08); dashboard memperbarui banner. */
export interface DispatchModeChangedPayload {
  mode: 'AUTO' | 'MANUAL';
  by: { id: string; name: string };
  at: string;
}

export interface BotHealthPayload {
  healthy: boolean;
  lastError?: string;
}

/** Daftar event dan bentuk payload-nya (PRD bagian 13). Nama event adalah bagian dari kontrak API. */
export interface RealtimeEvents {
  'order.created': OrderCard;
  'order.updated': OrderCard;
  'order.status_changed': OrderStatusChangedPayload;
  'alert.raised': AlertPayload;
  'alert.cleared': AlertPayload;
  'driver.status_changed': DriverStatusChangedPayload;
  'driver.updated': DriverUpdatedPayload;
  'dispatch.round_opened': DispatchRoundOpenedPayload;
  'dispatch.interest_added': DispatchInterestPayload;
  'dispatch.assigned': DispatchAssignedPayload;
  'dispatch.no_driver': DispatchNoDriverPayload;
  'auth.dispatch_key_locked': DispatchKeyLockedPayload;
  'dispatch.mode_changed': DispatchModeChangedPayload;
  'bot.health': BotHealthPayload;
}

export type RealtimeEventName = keyof RealtimeEvents;
