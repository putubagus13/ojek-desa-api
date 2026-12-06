import { Prisma } from '@prisma/client';
import { OrderCard, OrderDetail } from './dto/orders.dto';
import { CardAlert } from './order-alert.rules';

/** Relasi yang dibutuhkan untuk membentuk kartu/detail order. */
export const ORDER_INCLUDE = {
  customer: { select: { id: true, name: true, phone: true } },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.OrderInclude;

export type OrderRow = Prisma.OrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

/** Kartu untuk papan dan daftar order. */
export function toOrderCard(row: OrderRow, alert: CardAlert | null): OrderCard {
  return {
    id: row.id,
    code: row.code,
    dailyNumber: row.dailyNumber,
    service: row.service,
    status: row.status,
    statusChangedAt: row.statusChangedAt.toISOString(),
    customer: row.customer,
    pickup: { landmarkId: row.pickupLandmarkId, text: row.pickupText, zoneId: row.pickupZoneId },
    drop: { landmarkId: row.dropLandmarkId, text: row.dropText },
    distanceMeters: row.distanceMeters,
    fare: row.fare,
    isOutOfZone: row.isOutOfZone,
    estPurchase: row.estPurchase,
    prepayRequired: row.prepayRequired,
    prepaidConfirmed: row.prepaidConfirmed,
    locked: row.prepayRequired && !row.prepaidConfirmed,
    scheduledAt: row.scheduledAt ? row.scheduledAt.toISOString() : null,
    note: row.note,
    alert,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toOrderDetail(row: OrderRow, alert: CardAlert | null): OrderDetail {
  return { ...toOrderCard(row, alert), cancelReason: row.cancelReason, createdBy: row.createdBy };
}

/** Bentuk kartu dari detail, untuk event realtime (`OrderCard`). */
export function detailToCard(detail: OrderDetail): OrderCard {
  const { cancelReason, createdBy, ...card } = detail;
  void cancelReason;
  void createdBy;
  return card;
}
