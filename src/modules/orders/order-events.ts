import { OrderStatus, Prisma } from '@prisma/client';

export interface AdminOrderEvent {
  orderId: string;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  adminId: string;
  note: string;
}

/**
 * Mencatat riwayat order oleh admin (FR-ORD-04). Perubahan tanpa pindah status (mis. ubah data,
 * transfer diterima) dicatat dengan `fromStatus = toStatus` supaya tetap muncul di riwayat.
 */
export async function recordAdminEvent(
  tx: Prisma.TransactionClient,
  event: AdminOrderEvent,
): Promise<void> {
  await tx.orderEvent.create({
    data: {
      orderId: event.orderId,
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      actorType: 'ADMIN',
      actorId: event.adminId,
      note: event.note,
    },
  });
}
