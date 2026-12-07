import { Prisma } from '@prisma/client';

/** Order tidak lagi menunggu driver saat penetapan (mis. dibatalkan admin); transaksi pemanggil harus dibatalkan. */
export class OrderGone extends Error {}

export type AssignResult = 'ASSIGNED' | 'DRIVER_UNAVAILABLE';

/**
 * **Satu-satunya** jalur menetapkan driver ke order, dipakai dispatch otomatis maupun manual (CLAUDE.md).
 * Dijalankan di dalam transaksi pemanggil, dua langkah bersyarat:
 *  1. driver `ACTIVE` + `READY` → `BUSY` (gagal → `DRIVER_UNAVAILABLE`, tanpa efek apa pun);
 *  2. order `WAITING_DRIVER` → `ASSIGNED` untuk driver itu (gagal → `OrderGone`, pemanggil membatalkan transaksi
 *     sehingga langkah 1 ikut dibatalkan).
 * Indeks unik "satu order aktif per driver" di database menjadi jaring pengaman terakhir.
 */
export async function assignDriver(
  tx: Prisma.TransactionClient,
  input: { orderId: string; driverId: string; now: Date },
): Promise<AssignResult> {
  const driver = await tx.driver.updateMany({
    where: { id: input.driverId, accountStatus: 'ACTIVE', workStatus: 'READY' },
    data: { workStatus: 'BUSY', readySince: null, lastActivityAt: input.now },
  });
  if (driver.count === 0) return 'DRIVER_UNAVAILABLE';

  const order = await tx.order.updateMany({
    where: { id: input.orderId, status: 'WAITING_DRIVER' },
    data: { status: 'ASSIGNED', driverId: input.driverId, statusChangedAt: input.now },
  });
  if (order.count === 0) throw new OrderGone();
  return 'ASSIGNED';
}

/**
 * Membebaskan driver yang selesai atau diganti: `BUSY` → `READY` di zonanya (waktu siap dihitung ulang dari
 * sekarang), atau `OFF` bila zonanya tidak diketahui karena `READY` wajib punya zona (CHECK database).
 */
export async function releaseDriver(
  tx: Prisma.TransactionClient,
  driverId: string,
  now: Date = new Date(),
): Promise<void> {
  const driver = await tx.driver.findUnique({ where: { id: driverId }, select: { zoneId: true } });
  await tx.driver.updateMany({
    where: { id: driverId, workStatus: 'BUSY' },
    data: driver?.zoneId
      ? { workStatus: 'READY', readySince: now, lastActivityAt: now }
      : { workStatus: 'OFF', readySince: null, lastActivityAt: now },
  });
}
