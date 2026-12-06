import { Prisma } from '@prisma/client';
import { formatOrderCode, localDateKey } from './order-code';

/** Kunci advisory lock agar dua order yang dibuat bersamaan tidak mendapat nomor yang sama. */
const ORDER_NUMBER_LOCK_KEY = 4_301;

export interface AllocatedNumber {
  dateKey: string;
  dailyNumber: number;
  code: string;
}

/**
 * Mengalokasikan nomor harian berikutnya (FR-ORD-02) di dalam transaksi: `MAX(dailyNumber) + 1` untuk
 * tanggal setempat hari ini, dengan lock agar serial. Unique `(dateKey, dailyNumber)` dan `code`
 * di database menjadi pengaman terakhir. Nomor mulai dari 001 setiap hari menurut `app.timezone`.
 */
export async function allocateOrderNumber(
  tx: Prisma.TransactionClient,
  now: Date,
  timeZone: string,
): Promise<AllocatedNumber> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ORDER_NUMBER_LOCK_KEY})`;
  const dateKey = localDateKey(now, timeZone);
  const { _max } = await tx.order.aggregate({ where: { dateKey }, _max: { dailyNumber: true } });
  const dailyNumber = (_max.dailyNumber ?? 0) + 1;
  return { dateKey, dailyNumber, code: formatOrderCode(dateKey, dailyNumber) };
}
