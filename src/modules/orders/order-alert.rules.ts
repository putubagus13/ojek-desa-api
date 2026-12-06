import { OrderStatus } from '@prisma/client';

export type OrderAlertType = 'NOT_HEADING' | 'NO_PICKUP';

export interface OrderAlert {
  type: OrderAlertType;
  /** Sudah berapa menit order berada di status ini. */
  minutes: number;
}

export interface AlertThresholds {
  /** `alert.notHeadingMin`: ditetapkan ke driver tetapi belum berangkat. */
  notHeadingMin: number;
  /** `alert.noPickupMin`: sudah berangkat tetapi belum menandai jemput. */
  noPickupMin: number;
}

const MS_PER_MINUTE = 60_000;

/**
 * Tanda bahaya order menurut lamanya di status sekarang (FR-ORD-09). Hanya status yang batas
 * waktunya ada di pengaturan yang bisa menyala; status lain selalu `null`. Alert "tidak ada
 * driver" milik dispatch (S4) dan tidak dihitung dari lama status.
 */
export function evaluateOrderAlert(
  order: { status: OrderStatus; statusChangedAt: Date },
  now: Date,
  thresholds: AlertThresholds,
): OrderAlert | null {
  const minutes = Math.floor((now.getTime() - order.statusChangedAt.getTime()) / MS_PER_MINUTE);
  if (order.status === 'ASSIGNED' && minutes >= thresholds.notHeadingMin) {
    return { type: 'NOT_HEADING', minutes };
  }
  if (order.status === 'HEADING_PICKUP' && minutes >= thresholds.noPickupMin) {
    return { type: 'NO_PICKUP', minutes };
  }
  return null;
}

/** Teks alert untuk dashboard; `dailyNumber` tampil sebagai `#027`. */
export function alertMessage(dailyNumber: number, alert: OrderAlert): string {
  const label = `#${String(dailyNumber).padStart(3, '0')}`;
  return alert.type === 'NOT_HEADING'
    ? `Order ${label} sudah ${alert.minutes} menit ditetapkan tetapi driver belum berangkat menjemput`
    : `Order ${label} sudah ${alert.minutes} menit berangkat tetapi driver belum menandai jemput`;
}

/** Alert di kartu order (untuk papan dan daftar). */
export interface CardAlert {
  type: OrderAlertType;
  minutes: number;
  message: string;
}

/** Menggabungkan evaluasi dan teksnya; `null` bila order tidak sedang bermasalah. */
export function cardAlert(
  order: { status: OrderStatus; statusChangedAt: Date; dailyNumber: number },
  now: Date,
  thresholds: AlertThresholds,
): CardAlert | null {
  const alert = evaluateOrderAlert(order, now, thresholds);
  return alert ? { ...alert, message: alertMessage(order.dailyNumber, alert) } : null;
}
