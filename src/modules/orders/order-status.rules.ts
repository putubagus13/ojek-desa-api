import { OrderStatus } from '@prisma/client';

export const ORDER_STATUSES = Object.values(OrderStatus);

/**
 * Transisi status yang sah (FR-ORD-03). Selain alur maju, ada jalur mundur yang disengaja:
 * - `CONFIRMED → NEW`: order dikonfirmasi diubah sehingga perlu konfirmasi ulang customer.
 * - `ASSIGNED / HEADING_PICKUP → WAITING_DRIVER`: driver batal atau diganti, order dicarikan driver lagi.
 */
const TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  NEW: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['WAITING_DRIVER', 'NEW', 'CANCELLED'],
  WAITING_DRIVER: ['ASSIGNED', 'CANCELLED'],
  ASSIGNED: ['HEADING_PICKUP', 'WAITING_DRIVER', 'CANCELLED'],
  HEADING_PICKUP: ['ON_TRIP', 'WAITING_DRIVER', 'CANCELLED'],
  ON_TRIP: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

/** Satu-satunya tempat yang memutuskan apakah perpindahan status boleh dilakukan. */
export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Pembatalan hanya sebelum `ON_TRIP` (FR-ORD-06). */
export function canCancel(status: OrderStatus): boolean {
  return canTransition(status, 'CANCELLED');
}

export function isTerminal(status: OrderStatus): boolean {
  return TRANSITIONS[status].length === 0;
}

/** Order hanya boleh diubah sebelum dispatch dimulai. */
export function isEditable(status: OrderStatus): boolean {
  return status === 'NEW' || status === 'CONFIRMED';
}
