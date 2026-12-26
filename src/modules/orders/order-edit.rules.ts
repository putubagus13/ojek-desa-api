import { ServiceType } from '@prisma/client';

/** Bagian order yang bisa berubah lewat pengubahan order (FR-ORD-01). */
export interface OrderEditable {
  service: ServiceType;
  pickupText: string;
  dropText: string;
  distanceMeters: number;
  fare: number;
  scheduledAt: Date | null;
  estPurchase: number | null;
  note: string | null;
  prepayRequired: boolean;
  prepaidConfirmed: boolean;
  /** Pin peta titik bebas (FR-ORD-11): customer tidak melihatnya, jadi tidak memicu konfirmasi ulang. */
  pickupLat: number | null;
  pickupLng: number | null;
  dropLat: number | null;
  dropLng: number | null;
}

const LABELS = [
  ['service', 'layanan'],
  ['pickupText', 'jemput'],
  ['dropText', 'tujuan'],
  ['pickupLat', 'titik peta'],
  ['pickupLng', 'titik peta'],
  ['dropLat', 'titik peta'],
  ['dropLng', 'titik peta'],
  ['distanceMeters', 'jarak'],
  ['fare', 'tarif'],
  ['scheduledAt', 'jadwal'],
  ['estPurchase', 'perkiraan belanja'],
  ['note', 'catatan'],
] as const satisfies readonly (readonly [keyof OrderEditable, string])[];

/** Yang dilihat dan disetujui customer saat konfirmasi: kalau berubah, customer perlu dikonfirmasi ulang. */
const CUSTOMER_VISIBLE: ReadonlySet<keyof OrderEditable> = new Set([
  'service',
  'pickupText',
  'dropText',
  'distanceMeters',
  'fare',
  'scheduledAt',
]);

function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

const isLocked = (order: OrderEditable): boolean => order.prepayRequired && !order.prepaidConfirmed;

/** Nama bagian (Bahasa Indonesia) yang berbeda antara dua keadaan order, untuk catatan riwayat. */
export function changedFields(before: OrderEditable, after: OrderEditable): string[] {
  const labels = LABELS.filter(([key]) => !sameValue(before[key], after[key])).map(
    ([, label]) => label,
  );
  return [...new Set(labels)];
}

/**
 * Order yang sudah CONFIRMED kembali ke NEW bila ada yang berubah dari yang dikonfirmasi ke
 * customer (layanan, rute, jarak, tarif, jadwal), atau bila perubahan membuatnya terkunci
 * menunggu transfer. Perubahan catatan atau perkiraan belanja saja tidak membatalkan konfirmasi.
 */
export function requiresReconfirmation(before: OrderEditable, after: OrderEditable): boolean {
  const visibleChanged = LABELS.some(
    ([key]) => CUSTOMER_VISIBLE.has(key) && !sameValue(before[key], after[key]),
  );
  return visibleChanged || (isLocked(after) && !isLocked(before));
}

/**
 * Konfirmasi "transfer diterima" hanya berlaku untuk perkiraan belanja yang dikonfirmasi. Bila
 * perkiraan berubah atau transfer sudah tidak wajib, admin harus mencentang ulang bila perlu.
 */
export function nextPrepaidConfirmed(before: OrderEditable, after: OrderEditable): boolean {
  return (
    after.prepayRequired && before.prepaidConfirmed && before.estPurchase === after.estPurchase
  );
}
