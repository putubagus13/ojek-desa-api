import { OrderStatus } from '@prisma/client';
import { ORDER_STATUSES } from './order-status.rules';

/** `NEW,CONFIRMED` → daftar status; null bila ada yang kosong, tidak dikenal, atau daftarnya kosong. */
export function parseStatusList(value: string): OrderStatus[] | null {
  const parts = value.split(',').map((part) => part.trim());
  const valid = parts.every((part) => (ORDER_STATUSES as string[]).includes(part));
  if (!valid) return null;
  return [...new Set(parts as OrderStatus[])];
}

/** `2026-12-07` → `261207` (kunci tanggal order, menurut zona waktu aplikasi); null bila bukan tanggal nyata. */
export function dateToDateKey(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [, year, month, day] = match as unknown as [string, string, string, string];
  const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  const real =
    parsed.getUTCFullYear() === Number(year) &&
    parsed.getUTCMonth() === Number(month) - 1 &&
    parsed.getUTCDate() === Number(day);
  return real ? `${year.slice(2)}${month}${day}` : null;
}
