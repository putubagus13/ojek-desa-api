import { OrderStatus } from '@prisma/client';

export type OrderAlertType = 'NOT_HEADING' | 'NO_PICKUP' | 'NO_DRIVER';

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
 * Tanda bahaya order (FR-ORD-09). `NOT_HEADING` dan `NO_PICKUP` dihitung dari lamanya di status
 * sekarang terhadap batas di pengaturan. `NO_DRIVER` menyala begitu dispatch menyerah (dua ronde
 * tanpa pemenang) dan tidak bergantung pada lama; `noDriver` dihitung dari ronde order (lihat
 * `isNoDriver`). Status lain selalu `null`.
 */
export function evaluateOrderAlert(
  order: { status: OrderStatus; statusChangedAt: Date; noDriver?: boolean },
  now: Date,
  thresholds: AlertThresholds,
): OrderAlert | null {
  const minutes = Math.floor((now.getTime() - order.statusChangedAt.getTime()) / MS_PER_MINUTE);
  if (order.status === 'WAITING_DRIVER' && order.noDriver) return { type: 'NO_DRIVER', minutes };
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
  switch (alert.type) {
    case 'NOT_HEADING':
      return `Order ${label} sudah ${alert.minutes} menit ditetapkan tetapi driver belum berangkat menjemput`;
    case 'NO_PICKUP':
      return `Order ${label} sudah ${alert.minutes} menit berangkat tetapi driver belum menandai jemput`;
    case 'NO_DRIVER':
      return `Order ${label} belum mendapat driver setelah dua ronde. Kirim ulang atau pilih driver manual`;
  }
}

/** Ronde terakhir sebuah order, secukupnya untuk menilai apakah dispatch sudah menyerah. */
export interface LatestRound {
  status: 'OPEN' | 'CLOSED' | 'EXPIRED' | 'CANCELLED';
  attempt: number;
}

/** Jumlah ronde otomatis sebelum menyerah: ronde pertama + satu ronde ulang (PRD 7.5). */
export const MAX_AUTO_ATTEMPTS = 2;

/** Dispatch menyerah: order masih mencari driver, tidak ada ronde terbuka, dan ronde terakhir kedaluwarsa setelah percobaan penuh. */
export function isNoDriver(status: OrderStatus, latest: LatestRound | null | undefined): boolean {
  return (
    status === 'WAITING_DRIVER' &&
    latest?.status === 'EXPIRED' &&
    latest.attempt >= MAX_AUTO_ATTEMPTS
  );
}

/** Alert di kartu order (untuk papan dan daftar). */
export interface CardAlert {
  type: OrderAlertType;
  minutes: number;
  message: string;
}

/** Menggabungkan evaluasi dan teksnya; `null` bila order tidak sedang bermasalah. */
export function cardAlert(
  order: { status: OrderStatus; statusChangedAt: Date; dailyNumber: number; noDriver?: boolean },
  now: Date,
  thresholds: AlertThresholds,
): CardAlert | null {
  const alert = evaluateOrderAlert(order, now, thresholds);
  return alert ? { ...alert, message: alertMessage(order.dailyNumber, alert) } : null;
}
