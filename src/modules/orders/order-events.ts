import { ActorType, OrderStatus, Prisma } from '@prisma/client';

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

export interface OrderEventInput {
  orderId: string;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  actorType: ActorType;
  /** Id user (ADMIN), id driver (DRIVER), atau `null` (BOT/SYSTEM). */
  actorId: string | null;
  note: string;
}

/** Riwayat order untuk pelaku mana pun (admin, driver, bot, sistem). Dipakai dispatch dan tombol driver. */
export async function recordOrderEvent(
  tx: Prisma.TransactionClient,
  event: OrderEventInput,
): Promise<void> {
  await tx.orderEvent.create({ data: event });
}
