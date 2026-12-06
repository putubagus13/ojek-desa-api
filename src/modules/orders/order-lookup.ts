import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { ORDER_INCLUDE, OrderRow } from './order-mapper';

export const orderNotFound = (): NotFoundException =>
  new NotFoundException({ code: ERROR_CODES.ORDER_NOT_FOUND, message: 'Order tidak ditemukan' });

/** Membaca order beserta relasi kartu; bisa dipakai di dalam maupun di luar transaksi. */
export async function findOrderRow(
  db: Pick<Prisma.TransactionClient, 'order'>,
  id: string,
): Promise<OrderRow> {
  const row = await db.order.findUnique({ where: { id }, include: ORDER_INCLUDE });
  if (!row) throw orderNotFound();
  return row;
}
