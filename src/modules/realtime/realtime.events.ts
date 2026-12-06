import { OrderStatus } from '@prisma/client';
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

/** Daftar event dan bentuk payload-nya (PRD bagian 13). Nama event adalah bagian dari kontrak API. */
export interface RealtimeEvents {
  'order.created': OrderCard;
  'order.updated': OrderCard;
  'order.status_changed': OrderStatusChangedPayload;
  'alert.raised': AlertPayload;
  'alert.cleared': AlertPayload;
}

export type RealtimeEventName = keyof RealtimeEvents;
