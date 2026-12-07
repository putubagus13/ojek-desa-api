import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { groupCancelledMessage, orderCancelledDm } from '../dispatch/dispatch.messages';
import { releasedState } from '../drivers/driver-work.rules';
import { DriverRealtimeService } from '../drivers/driver-realtime.service';
import { TelegramService } from '../telegram/telegram.service';

/** Apa yang dilepas saat order dibatalkan; dipakai untuk mengabari driver dan grup setelah commit. */
export interface ReleaseEffects {
  driverId: string | null;
  driverTelegramUserId: bigint | null;
  groupMessageId: number | null;
}

const NO_EFFECTS: ReleaseEffects = {
  driverId: null,
  driverTelegramUserId: null,
  groupMessageId: null,
};
const NO_KEYBOARD = {
  reply_markup: { inline_keyboard: [] as { text: string; callback_data: string }[][] },
};

/**
 * Pembatalan order oleh admin harus melepas apa yang sudah dipegang dispatch: driver BUSY kembali READY
 * dan ronde yang masih terbuka ditutup. Bagian database dikerjakan di transaksi pembatalan itu sendiri
 * (tidak ada keadaan setengah jadi); pesan Telegram dan event realtime menyusul setelah commit.
 */
@Injectable()
export class OrderReleaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly drivers: DriverRealtimeService,
  ) {}

  async releaseInTransaction(
    tx: Prisma.TransactionClient,
    order: { id: string; driverId: string | null },
    now = new Date(),
    serviceOpen = true,
  ): Promise<ReleaseEffects> {
    const round = await tx.dispatchRound.findFirst({
      where: { orderId: order.id, status: 'OPEN' },
      select: { id: true, telegramMessageId: true },
    });
    if (round) {
      await tx.dispatchRound.update({
        where: { id: round.id },
        data: { status: 'CANCELLED', closedAt: now, reason: 'Order dibatalkan admin' },
      });
    }
    const driver = order.driverId
      ? await tx.driver.findUnique({
          where: { id: order.driverId },
          select: { id: true, zoneId: true, telegramUserId: true },
        })
      : null;
    if (driver) {
      await tx.driver.updateMany({
        where: { id: driver.id, workStatus: 'BUSY' },
        data: releasedState(driver.zoneId, now, serviceOpen),
      });
    }
    if (!round && !driver) return NO_EFFECTS;
    return {
      driverId: driver?.id ?? null,
      driverTelegramUserId: driver?.telegramUserId ?? null,
      groupMessageId: round?.telegramMessageId ?? null,
    };
  }

  /** Setelah commit: ubah pesan grup, kabari driver, dan segarkan panel driver. */
  async notify(dailyNumber: number, effects: ReleaseEffects): Promise<void> {
    const groupId = this.telegram.orderGroupId;
    if (groupId !== null && effects.groupMessageId !== null) {
      await this.telegram.editMessage(
        groupId,
        effects.groupMessageId,
        groupCancelledMessage(dailyNumber),
        NO_KEYBOARD,
      );
    }
    if (effects.driverTelegramUserId !== null) {
      await this.telegram.sendMessage(effects.driverTelegramUserId, orderCancelledDm(dailyNumber));
    }
    if (effects.driverId === null) return;
    const driver = await this.prisma.driver.findUnique({
      where: { id: effects.driverId },
      select: { id: true, workStatus: true, zoneId: true, readySince: true, lastActivityAt: true },
    });
    if (driver) this.drivers.statusChanged(driver);
  }
}
