import { OrderStatus, ServiceType } from '@prisma/client';
import { localMinutesOfDay } from '../service-hours/service-hours.rules';

const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

export interface DailyOrderRow {
  status: OrderStatus;
  service: ServiceType;
  createdAt: Date;
  fare: number;
  zone: { id: string; code: string; name: string };
}

export interface DailyReport {
  date: string;
  timeZone: string;
  totals: {
    orders: number;
    completed: number;
    cancelled: number;
    /** Belum selesai maupun batal: masih berjalan atau menunggu. */
    inProgress: number;
    /** Jumlah tarif order selesai (rupiah). */
    completedFare: number;
  };
  byStatus: Record<OrderStatus, number>;
  byService: Record<ServiceType, number>;
  byHour: { hour: number; orders: number }[];
  byZone: { zoneId: string; code: string; name: string; orders: number }[];
}

function zeroed<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;
}

/**
 * Ringkasan satu hari (FR-RPT-01): order per status, layanan, jam (menurut zona waktu aplikasi), dan
 * zona jemput. Semua kategori selalu ada (nol bila kosong) supaya tampilan tidak perlu menebak kuncinya.
 */
export function buildDailyReport(
  date: string,
  timeZone: string,
  rows: readonly DailyOrderRow[],
): DailyReport {
  const byStatus = zeroed(Object.values(OrderStatus));
  const byService = zeroed(Object.values(ServiceType));
  const hours = Array.from({ length: HOURS_PER_DAY }, () => 0);
  const zones = new Map<string, DailyReport['byZone'][number]>();
  let completedFare = 0;

  for (const row of rows) {
    byStatus[row.status] += 1;
    byService[row.service] += 1;
    const hour = Math.floor(localMinutesOfDay(row.createdAt, timeZone) / MINUTES_PER_HOUR);
    hours[hour] = (hours[hour] ?? 0) + 1;
    const zone = zones.get(row.zone.id) ?? { zoneId: row.zone.id, ...pick(row.zone), orders: 0 };
    zone.orders += 1;
    zones.set(row.zone.id, zone);
    if (row.status === 'COMPLETED') completedFare += row.fare;
  }

  return {
    date,
    timeZone,
    totals: {
      orders: rows.length,
      completed: byStatus.COMPLETED,
      cancelled: byStatus.CANCELLED,
      inProgress: rows.length - byStatus.COMPLETED - byStatus.CANCELLED,
      completedFare,
    },
    byStatus,
    byService,
    byHour: hours.map((orders, hour) => ({ hour, orders })),
    byZone: [...zones.values()].sort((a, b) => b.orders - a.orders || a.code.localeCompare(b.code)),
  };
}

const pick = (zone: { code: string; name: string }): { code: string; name: string } => ({
  code: zone.code,
  name: zone.name,
});
