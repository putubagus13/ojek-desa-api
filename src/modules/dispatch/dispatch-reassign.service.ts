import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { OrderStatus, Prisma } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { PrismaService } from '../../prisma/prisma.service';
import { recordOrderEvent } from '../orders/order-events';
import { orderNotFound } from '../orders/order-lookup';
import { TelegramService } from '../telegram/telegram.service';
import { StatusStep } from './dispatch-callback';
import { ServiceHoursService } from '../service-hours/service-hours.service';
import { OrderGone, releaseDriver } from './dispatch-assignment';
import { DispatchNotifier } from './dispatch-notifier.service';
import { ManualDriverBody, ManualStatusBody } from './dto/dispatch-manual.dto';
import { adminReassignedDm, adminStepDm } from './dispatch.messages';
import { DriverOrderService } from './driver-order.service';

const conflict = (code: string, message: string): ConflictException =>
  new ConflictException({ code, message });
interface SwapContext {
  from: OrderStatus;
  previous: string;
  next: { id: string; name: string };
  reason: string;
}

const REASSIGNABLE: readonly OrderStatus[] = ['ASSIGNED', 'HEADING_PICKUP'];

const STEP_OF: Readonly<Record<ManualStatusBody['status'], StatusStep>> = {
  HEADING_PICKUP: 'otw',
  ON_TRIP: 'pick',
  COMPLETED: 'done',
};
const STEP_TEXT: Readonly<Record<ManualStatusBody['status'], string>> = {
  HEADING_PICKUP: 'OTW (berangkat menjemput)',
  ON_TRIP: 'JEMPUT (customer sudah naik)',
  COMPLETED: 'SELESAI',
};

/**
 * Ganti driver dan ubah status atas nama driver (FR-DSP-06, FR-DSP-07). Keduanya butuh elevation dan alasan
 * (dijaga di controller) dan tercatat di riwayat order dengan pelaku `ADMIN`.
 */
@Injectable()
export class DispatchReassignService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifier: DispatchNotifier,
    private readonly telegram: TelegramService,
    private readonly driverOrders: DriverOrderService,
    private readonly hours: ServiceHoursService,
  ) {}

  /**
   * Menggantikan driver order `ASSIGNED`/`HEADING_PICKUP`. Satu transaksi: driver baru diklaim, order berpindah
   * ke driver baru dengan status `ASSIGNED`, driver lama kembali `READY`. Riwayat mencatat dua langkah lewat
   * `WAITING_DRIVER` agar sesuai aturan status.
   */
  async reassign(user: AuthenticatedUser, orderId: string, input: ManualDriverBody): Promise<void> {
    const { order, next } = await this.loadForReassign(orderId, input.driverId);
    await this.swap(user, orderId, {
      from: order.status,
      previous: order.driver.id,
      next,
      reason: input.reason,
    });
    if (order.driver.telegramUserId !== null) {
      await this.telegram.sendMessage(
        order.driver.telegramUserId,
        adminReassignedDm(order.dailyNumber),
      );
    }
    await this.notifier.publishDriver(order.driver.id);
    await this.notifier.afterManualAssigned({
      orderId,
      dailyNumber: order.dailyNumber,
      driver: next,
      groupMessageId: null,
      from: order.status,
      actor: { id: user.id, name: user.name },
    });
  }

  /** Langkah maju atas nama driver; langkah yang sudah tercapai tidak mengubah apa pun. */
  async statusOnBehalf(
    user: AuthenticatedUser,
    orderId: string,
    input: ManualStatusBody,
  ): Promise<void> {
    const outcome = await this.driverOrders.advanceByAdmin(
      { id: user.id, name: user.name },
      orderId,
      STEP_OF[input.status],
      input.reason,
    );
    if (!outcome.ok) {
      if (outcome.reason === 'NOT_FOUND') throw orderNotFound();
      throw conflict(
        ERROR_CODES.ORDER_STATUS_INVALID,
        'Langkah ini tidak berlaku untuk status order sekarang (atau order belum punya driver).',
      );
    }
    if (!outcome.changed || !outcome.driverId) return;

    const driver = await this.prisma.driver.findUnique({
      where: { id: outcome.driverId },
      select: { telegramUserId: true },
    });
    await this.notifier.sendDriverView(
      orderId,
      driver?.telegramUserId ?? null,
      adminStepDm(outcome.dailyNumber, STEP_TEXT[input.status]),
    );
  }

  private async loadForReassign(
    orderId: string,
    nextDriverId: string,
  ): Promise<{
    order: {
      status: OrderStatus;
      dailyNumber: number;
      driver: { id: string; telegramUserId: bigint | null };
    };
    next: { id: string; name: string; plate: string; telegramUserId: bigint | null };
  }> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        status: true,
        dailyNumber: true,
        driver: { select: { id: true, telegramUserId: true } },
      },
    });
    if (!order) throw orderNotFound();
    if (!REASSIGNABLE.includes(order.status) || !order.driver) {
      throw conflict(
        ERROR_CODES.ORDER_STATUS_INVALID,
        `Order berstatus ${order.status} tidak bisa diganti drivernya`,
      );
    }
    if (order.driver.id === nextDriverId) {
      throw new ConflictException({
        code: ERROR_CODES.DISPATCH_SAME_DRIVER,
        message: 'Driver yang dipilih sudah memegang order ini.',
      });
    }
    const next = await this.findDriver(nextDriverId);
    return { order: { ...order, driver: order.driver }, next };
  }

  private async findDriver(
    id: string,
  ): Promise<{ id: string; name: string; plate: string; telegramUserId: bigint | null }> {
    const driver = await this.prisma.driver.findUnique({
      where: { id },
      select: { id: true, name: true, plate: true, telegramUserId: true },
    });
    if (!driver)
      throw new NotFoundException({
        code: ERROR_CODES.DRIVER_NOT_FOUND,
        message: 'Driver tidak ditemukan',
      });
    return driver;
  }

  private async swap(user: AuthenticatedUser, orderId: string, ctx: SwapContext): Promise<void> {
    const serviceOpen = await this.hours.isOpen();
    try {
      await this.prisma.$transaction(async (tx) => {
        const now = new Date();
        const claimed = await tx.driver.updateMany({
          where: { id: ctx.next.id, accountStatus: 'ACTIVE', workStatus: 'READY' },
          data: { workStatus: 'BUSY', readySince: null, lastActivityAt: now },
        });
        if (claimed.count === 0)
          throw conflict(
            ERROR_CODES.DRIVER_NOT_AVAILABLE,
            'Driver ini tidak sedang READY. Pilih driver lain.',
          );
        const moved = await tx.order.updateMany({
          where: { id: orderId, driverId: ctx.previous, status: ctx.from },
          data: { status: 'ASSIGNED', driverId: ctx.next.id, statusChangedAt: now },
        });
        if (moved.count === 0) throw new OrderGone();
        await releaseDriver(tx, ctx.previous, now, serviceOpen);
        await this.recordSwap(tx, user.id, orderId, ctx, now);
      });
    } catch (error) {
      if (error instanceof OrderGone)
        throw conflict(
          ERROR_CODES.ORDER_STATUS_INVALID,
          'Status order baru saja berubah, muat ulang',
        );
      throw error;
    }
  }

  private async recordSwap(
    tx: Prisma.TransactionClient,
    userId: string,
    orderId: string,
    ctx: SwapContext,
    now: Date,
  ): Promise<void> {
    const base = { orderId, actorType: 'ADMIN' as const, actorId: userId };
    await recordOrderEvent(tx, {
      ...base,
      fromStatus: ctx.from,
      toStatus: 'WAITING_DRIVER',
      note: `Ganti driver: ${ctx.reason}`,
    });
    await recordOrderEvent(tx, {
      ...base,
      fromStatus: 'WAITING_DRIVER',
      toStatus: 'ASSIGNED',
      note: `Ditetapkan manual ke ${ctx.next.name} (menggantikan driver sebelumnya): ${ctx.reason}`,
    });
    await tx.dispatchRound.create({
      data: {
        orderId,
        mode: 'MANUAL',
        status: 'CLOSED',
        closedAt: now,
        winnerDriverId: ctx.next.id,
        decidedBy: 'ADMIN',
        decidedByUserId: userId,
        reason: `Ganti driver: ${ctx.reason}`,
      },
    });
  }
}
