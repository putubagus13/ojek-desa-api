import { OrderStatus } from '@prisma/client';

const RATING_DECIMALS = 100;

export interface DriverInfo {
  id: string;
  name: string;
  plate: string;
}

export interface DriverOrderRow {
  driverId: string;
  status: OrderStatus;
  rating: number | null;
}

export interface DriverInterestRow {
  driverId: string;
  /** Detik dari ronde dibuka sampai driver menekan AMBIL. */
  responseSec: number;
}

export interface DriverReportRow {
  driverId: string;
  name: string;
  plate: string;
  /** Order yang dipegang driver pada periode (semua status). */
  orders: number;
  completed: number;
  /** Kali driver membatalkan order yang sudah dipegangnya lewat bot. */
  cancelledByDriver: number;
  ratingAverage: number | null;
  ratingCount: number;
  /** Berapa kali menekan AMBIL pada periode. */
  interests: number;
  /** Rata-rata lama menekan AMBIL sejak ronde dibuka (detik); null bila tidak pernah. */
  avgResponseSec: number | null;
}

const mean = (values: readonly number[]): number | null =>
  values.length === 0 ? null : values.reduce((sum, v) => sum + v, 0) / values.length;

function group<T extends { driverId: string }>(rows: readonly T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) map.set(row.driverId, [...(map.get(row.driverId) ?? []), row]);
  return map;
}

/**
 * Laporan per driver (FR-RPT-02). Hanya driver yang punya aktivitas pada periode yang muncul; urutan
 * dari yang paling banyak menyelesaikan order, lalu nama. Rating hanya dari order yang sudah dinilai.
 */
export function buildDriverReport(input: {
  drivers: readonly DriverInfo[];
  orders: readonly DriverOrderRow[];
  cancelledByDriver: readonly { driverId: string }[];
  interests: readonly DriverInterestRow[];
}): DriverReportRow[] {
  const orders = group(input.orders);
  const cancels = group(input.cancelledByDriver);
  const interests = group(input.interests);

  const rows: DriverReportRow[] = [];
  for (const driver of input.drivers) {
    const own = orders.get(driver.id) ?? [];
    const ownCancels = cancels.get(driver.id) ?? [];
    const ownInterests = interests.get(driver.id) ?? [];
    if (own.length + ownCancels.length + ownInterests.length === 0) continue;

    const ratings = own.flatMap((o) => (o.rating === null ? [] : [o.rating]));
    const rating = mean(ratings);
    const response = mean(ownInterests.map((i) => Math.max(0, i.responseSec)));
    rows.push({
      driverId: driver.id,
      name: driver.name,
      plate: driver.plate,
      orders: own.length,
      completed: own.filter((o) => o.status === 'COMPLETED').length,
      cancelledByDriver: ownCancels.length,
      ratingAverage:
        rating === null ? null : Math.round(rating * RATING_DECIMALS) / RATING_DECIMALS,
      ratingCount: ratings.length,
      interests: ownInterests.length,
      avgResponseSec: response === null ? null : Math.round(response),
    });
  }
  return rows.sort((a, b) => b.completed - a.completed || a.name.localeCompare(b.name));
}
