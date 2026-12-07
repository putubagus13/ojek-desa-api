import { InjectQueue } from '@nestjs/bullmq';
import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { OrderStatus, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { PrismaService } from '../../prisma/prisma.service';
import { recordOrderEvent } from '../orders/order-events';
import { orderNotFound } from '../orders/order-lookup';
import { DISPATCH_QUEUE, RoundJobData } from '../queue/queue.constants';
import { SettingsService } from '../settings/settings.service';
import { DispatchCandidatesService } from './dispatch-candidates.service';
import { OrderGone, assignDriver } from './dispatch-assignment';
import { DispatchNotifier } from './dispatch-notifier.service';
import { roundJobId } from './dispatch-round.service';
import { CandidateList, ManualDriverBody } from './dto/dispatch-manual.dto';
import { outOfZoneAllowed } from './dispatch.eligibility';
import { waitingMinutes } from '../drivers/driver-work.rules';

const conflict = (code: string, message: string): ConflictException =>
  new ConflictException({ code, message });
const DISPATCHABLE: readonly OrderStatus[] = ['CONFIRMED', 'WAITING_DRIVER'];

interface Done {
  dailyNumber: number;
  groupMessageId: number | null;
  cancelledRoundId: string | null;
  from: OrderStatus;
}

/** assign tidak boleh menimpa ronde yang terbuka (harus take-over), dan take-over butuh ronde yang terbuka. */
function assertRoundRule(open: { id: string } | null, takeOver: boolean): void {
  if (open && !takeOver) {
    throw conflict(
      ERROR_CODES.DISPATCH_ROUND_OPEN,
      'Order ini sedang dalam ronde otomatis. Gunakan ambil alih (take-over).',
    );
  }
  if (!open && takeOver) {
    throw conflict(
      ERROR_CODES.DISPATCH_NO_OPEN_ROUND,
      'Tidak ada ronde otomatis yang terbuka untuk diambil alih.',
    );
  }
}

interface OpenRound {
  id: string;
  telegramMessageId: number | null;
}

/**
 * Dispatch manual (FR-DSP-04, FR-DSP-05): admin memilih driver (assign) atau mengambil alih ronde otomatis
 * yang sedang berjalan (take-over). Penetapan memakai `assignDriver()` yang sama dengan dispatch otomatis. Semua
 * aksi butuh elevation (dijaga di controller) dan alasan; keduanya tercatat di riwayat order, `DispatchRound`
 * (mode `MANUAL`), dan audit.
 */
@Injectable()
export class DispatchManualService {
  private readonly logger = new Logger(DispatchManualService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly candidates: DispatchCandidatesService,
    private readonly notifier: DispatchNotifier,
    @InjectQueue(DISPATCH_QUEUE) private readonly queue: Queue<RoundJobData>,
  ) {}

  /** Kandidat terurut sebagai saran (algoritma yang sama dengan otomatis). Hanya lihat: tanpa elevation. */
  async candidateList(orderId: string): Promise<CandidateList> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, pickupZoneId: true, isOutOfZone: true },
    });
    if (!order) throw orderNotFound();
    const now = new Date();
    const { ranked, ready, readyCount } = await this.candidates.rank(this.prisma, order, null, now);
    const zones = await this.prisma.zone.findMany({ select: { id: true, code: true, name: true } });
    const zoneOf = new Map(zones.map((z) => [z.id, z]));
    const minReady = (await this.settings.getValues())['dispatch.minReadyForOutOfZone'];
    const byId = new Map(ready.map((d) => [d.id, d]));

    return {
      orderId,
      isOutOfZone: order.isOutOfZone,
      readyCount,
      autoEligible: outOfZoneAllowed({ isOutOfZone: order.isOutOfZone, readyCount, minReady }),
      candidates: ranked.flatMap((c) => {
        const driver = byId.get(c.id);
        const zone = zoneOf.get(c.zoneId);
        if (!driver || !zone) return [];
        return [
          {
            rank: c.rank,
            driverId: c.id,
            name: driver.name,
            plate: driver.plate,
            zone,
            zoneDistance: c.zoneDistance,
            ordersToday: c.ordersToday,
            waitingMinutes:
              waitingMinutes({ workStatus: 'READY', readySince: c.readySince }, now) ?? 0,
            headingToZone: c.headingToZone,
          },
        ];
      }),
    };
  }

  assign(user: AuthenticatedUser, orderId: string, input: ManualDriverBody): Promise<void> {
    return this.run(user, orderId, input, false);
  }

  takeOver(user: AuthenticatedUser, orderId: string, input: ManualDriverBody): Promise<void> {
    return this.run(user, orderId, input, true);
  }

  private async run(
    user: AuthenticatedUser,
    orderId: string,
    input: ManualDriverBody,
    takeOver: boolean,
  ): Promise<void> {
    const driver = await this.prisma.driver.findUnique({
      where: { id: input.driverId },
      select: { id: true, name: true, plate: true, telegramUserId: true },
    });
    if (!driver)
      throw new NotFoundException({
        code: ERROR_CODES.DRIVER_NOT_FOUND,
        message: 'Driver tidak ditemukan',
      });

    const done = await this.transact(user, orderId, driver, input.reason, takeOver);
    await this.dropJobs(done.cancelledRoundId);
    await this.notifier.afterManualAssigned({
      orderId,
      dailyNumber: done.dailyNumber,
      driver,
      groupMessageId: done.groupMessageId,
      from: done.from,
      actor: { id: user.id, name: user.name },
    });
  }

  private async transact(
    user: AuthenticatedUser,
    orderId: string,
    driver: { id: string; name: string },
    reason: string,
    takeOver: boolean,
  ): Promise<Done> {
    try {
      return await this.prisma.$transaction((tx) =>
        this.assignInTx(tx, { user, orderId, driver, reason, takeOver }),
      );
    } catch (error) {
      if (error instanceof OrderGone) {
        throw conflict(
          ERROR_CODES.ORDER_STATUS_INVALID,
          'Status order baru saja berubah, muat ulang',
        );
      }
      throw error;
    }
  }

  private async assignInTx(
    tx: Prisma.TransactionClient,
    ctx: {
      user: AuthenticatedUser;
      orderId: string;
      driver: { id: string; name: string };
      reason: string;
      takeOver: boolean;
    },
  ): Promise<Done> {
    const now = new Date();
    const order = await this.loadDispatchable(tx, ctx.orderId);
    const open = await this.lockOpenRound(tx, ctx.orderId);
    assertRoundRule(open, ctx.takeOver);
    if (open) await this.cancelRound(tx, open.id, ctx.user.id, ctx.reason, now);
    if (order.status === 'CONFIRMED')
      await this.moveToWaiting(tx, ctx.orderId, ctx.user.id, ctx.reason, now);

    const result = await assignDriver(tx, { orderId: ctx.orderId, driverId: ctx.driver.id, now });
    if (result === 'DRIVER_UNAVAILABLE') {
      throw conflict(
        ERROR_CODES.DRIVER_NOT_AVAILABLE,
        'Driver ini tidak sedang READY. Pilih driver lain.',
      );
    }
    await this.recordAssignment(tx, { ...ctx, userId: ctx.user.id, now });
    return {
      dailyNumber: order.dailyNumber,
      groupMessageId: open?.telegramMessageId ?? null,
      cancelledRoundId: open?.id ?? null,
      from: order.status,
    };
  }

  private async loadDispatchable(
    tx: Prisma.TransactionClient,
    orderId: string,
  ): Promise<{ status: OrderStatus; dailyNumber: number }> {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: { status: true, dailyNumber: true, prepayRequired: true, prepaidConfirmed: true },
    });
    if (!order) throw orderNotFound();
    if (!DISPATCHABLE.includes(order.status)) {
      throw conflict(
        ERROR_CODES.DISPATCH_NOT_AVAILABLE,
        `Order berstatus ${order.status} tidak bisa ditetapkan manual. Untuk mengganti driver gunakan reassign.`,
      );
    }
    if (order.prepayRequired && !order.prepaidConfirmed) {
      throw conflict(
        ERROR_CODES.PREPAY_REQUIRED,
        'Order ini wajib transfer dulu sebelum dikirim ke driver.',
      );
    }
    return order;
  }

  /** Mengunci ronde OPEN order (bila ada) agar penutupan otomatis tidak berebut dengan pengambilalihan. */
  private async lockOpenRound(
    tx: Prisma.TransactionClient,
    orderId: string,
  ): Promise<OpenRound | null> {
    const rows = await tx.$queryRaw<OpenRound[]>`
      SELECT "id", "telegramMessageId" FROM "DispatchRound" WHERE "orderId" = ${orderId} AND "status" = 'OPEN' FOR UPDATE`;
    return rows[0] ?? null;
  }

  private async cancelRound(
    tx: Prisma.TransactionClient,
    roundId: string,
    userId: string,
    reason: string,
    now: Date,
  ): Promise<void> {
    await tx.dispatchRound.update({
      where: { id: roundId },
      data: {
        status: 'CANCELLED',
        closedAt: now,
        decidedBy: 'ADMIN',
        decidedByUserId: userId,
        reason: `Diambil alih admin: ${reason}`,
      },
    });
  }

  private async moveToWaiting(
    tx: Prisma.TransactionClient,
    orderId: string,
    userId: string,
    reason: string,
    now: Date,
  ): Promise<void> {
    const { count } = await tx.order.updateMany({
      where: { id: orderId, status: 'CONFIRMED' },
      data: { status: 'WAITING_DRIVER', statusChangedAt: now },
    });
    if (count === 0) throw new OrderGone();
    await recordOrderEvent(tx, {
      orderId,
      fromStatus: 'CONFIRMED',
      toStatus: 'WAITING_DRIVER',
      actorType: 'ADMIN',
      actorId: userId,
      note: `Dispatch manual: ${reason}`,
    });
  }

  private async recordAssignment(
    tx: Prisma.TransactionClient,
    input: {
      orderId: string;
      driver: { id: string; name: string };
      userId: string;
      reason: string;
      takeOver: boolean;
      now: Date;
    },
  ): Promise<void> {
    await tx.dispatchRound.create({
      data: {
        orderId: input.orderId,
        mode: 'MANUAL',
        status: 'CLOSED',
        closedAt: input.now,
        winnerDriverId: input.driver.id,
        decidedBy: 'ADMIN',
        decidedByUserId: input.userId,
        reason: input.reason,
      },
    });
    await recordOrderEvent(tx, {
      orderId: input.orderId,
      fromStatus: 'WAITING_DRIVER',
      toStatus: 'ASSIGNED',
      actorType: 'ADMIN',
      actorId: input.userId,
      note: `Ditetapkan manual ke ${input.driver.name}${input.takeOver ? ' (ambil alih ronde otomatis)' : ''}: ${input.reason}`,
    });
  }

  /** Job penutupan ronde yang diambil alih tidak perlu lagi; bila gagal dihapus, penutup idempoten melewatinya. */
  private async dropJobs(roundId: string | null): Promise<void> {
    if (!roundId) return;
    for (const kind of ['close', 'fast'] as const) {
      try {
        await this.queue.remove(roundJobId(kind, roundId));
      } catch (error) {
        this.logger.warn(`Gagal menghapus job ${kind} ronde ${roundId}: ${String(error)}`);
      }
    }
  }
}
