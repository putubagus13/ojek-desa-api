import { Prisma } from '@prisma/client';
import { OrderCard, OrderDetail } from './dto/orders.dto';
import { CardAlert, isNoDriver } from './order-alert.rules';

/** Relasi yang dibutuhkan untuk membentuk kartu/detail order. */
export const ORDER_INCLUDE = {
  customer: { select: { id: true, name: true, phone: true } },
  createdBy: { select: { id: true, name: true } },
  driver: { select: { id: true, name: true, plate: true, vehicle: true, phone: true } },
  /** Ronde terakhir: menentukan ronde yang sedang berjalan dan apakah dispatch sudah menyerah. */
  rounds: {
    orderBy: { opensAt: 'desc' },
    take: 1,
    select: {
      id: true,
      status: true,
      attempt: true,
      closesAt: true,
      _count: { select: { interests: true } },
    },
  },
} satisfies Prisma.OrderInclude;

export type OrderRow = Prisma.OrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

const toPickup = (row: OrderRow): OrderCard['pickup'] => ({
  landmarkId: row.pickupLandmarkId,
  text: row.pickupText,
  zoneId: row.pickupZoneId,
  lat: row.pickupLat,
  lng: row.pickupLng,
});

const toDrop = (row: OrderRow): OrderCard['drop'] => ({
  landmarkId: row.dropLandmarkId,
  text: row.dropText,
  lat: row.dropLat,
  lng: row.dropLng,
});

/** Kartu untuk papan dan daftar order. */
export function toOrderCard(row: OrderRow, alert: CardAlert | null): OrderCard {
  const latest = row.rounds[0];
  const open = latest?.status === 'OPEN' ? latest : null;
  return {
    id: row.id,
    code: row.code,
    dailyNumber: row.dailyNumber,
    service: row.service,
    status: row.status,
    statusChangedAt: row.statusChangedAt.toISOString(),
    customer: row.customer,
    pickup: toPickup(row),
    drop: toDrop(row),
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
    driver: row.driver
      ? { id: row.driver.id, name: row.driver.name, plate: row.driver.plate }
      : null,
    round: open
      ? {
          id: open.id,
          attempt: open.attempt,
          closesAt: open.closesAt ? open.closesAt.toISOString() : null,
          interestCount: open._count.interests,
        }
      : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toOrderDetail(row: OrderRow, alert: CardAlert | null): OrderDetail {
  return {
    ...toOrderCard(row, alert),
    cancelReason: row.cancelReason,
    rating: row.rating,
    createdBy: row.createdBy,
    driverPhone: row.driver?.phone ?? null,
  };
}

/** Bentuk kartu dari detail, untuk event realtime (`OrderCard`). */
export function detailToCard(detail: OrderDetail): OrderCard {
  const { cancelReason, rating, createdBy, driverPhone, ...card } = detail;
  void cancelReason;
  void rating;
  void createdBy;
  void driverPhone;
  return card;
}

/** Masukan penilaian alert dari baris order (termasuk apakah dispatch sudah menyerah). */
export function alertSource(row: OrderRow): {
  status: OrderRow['status'];
  statusChangedAt: Date;
  dailyNumber: number;
  noDriver: boolean;
} {
  return {
    status: row.status,
    statusChangedAt: row.statusChangedAt,
    dailyNumber: row.dailyNumber,
    noDriver: isNoDriver(row.status, row.rounds[0]),
  };
}
