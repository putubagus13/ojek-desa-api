import { InjectQueue } from '@nestjs/bullmq';
import {
  BadGatewayException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { OrderStatus, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { canOperate } from '../drivers/driver-account.rules';
import { recordOrderEvent } from '../orders/order-events';
import { MAX_AUTO_ATTEMPTS } from '../orders/order-alert.rules';
import { orderNotFound } from '../orders/order-lookup';
import {
  DISPATCH_QUEUE,
  JOB_CLOSE_ROUND,
  JOB_FAST_ASSIGN,
  RoundJobData,
} from '../queue/queue.constants';
import { SettingsService } from '../settings/settings.service';
import { TelegramService } from '../telegram/telegram.service';
import { DispatchCandidatesService } from './dispatch-candidates.service';
import { DispatchNotifier } from './dispatch-notifier.service';
import { InterestOutcome, OpenRoundInput, OpenedRound } from './dispatch.types';

const MS_PER_SECOND = 1000;
const DISPATCHABLE: readonly OrderStatus[] = ['CONFIRMED', 'WAITING_DRIVER'];

const conflict = (code: string, message: string): ConflictException =>
  new ConflictException({ code, message });

function assertDispatchable(order: {
  status: OrderStatus;
  prepayRequired: boolean;
  prepaidConfirmed: boolean;
}): void {
  if (!DISPATCHABLE.includes(order.status)) {
    throw conflict(
      ERROR_CODES.DISPATCH_NOT_AVAILABLE,
      `Order berstatus ${order.status} tidak bisa dikirim ke driver`,
    );
  }
  if (order.prepayRequired && !order.prepaidConfirmed) {
    throw conflict(
      ERROR_CODES.PREPAY_REQUIRED,
      'Order ini wajib transfer dulu sebelum dikirim ke driver.',
    );
  }
}

export const roundJobId = (kind: 'close' | 'fast', roundId: string): string => `${kind}_${roundId}`;

/**
 * Membuka ronde dispatch otomatis dan mencatat minat driver (FR-DSP-03). Penutupan ronde ada di
 * `DispatchCloseService`. Semua langkah tulis berada di transaksi; pesan Telegram dan event realtime
 * dikirim setelah commit.
 */
@Injectable()
export class DispatchRoundService {
  private readonly logger = new Logger(DispatchRoundService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly telegram: TelegramService,
    private readonly candidates: DispatchCandidatesService,
    private readonly notifier: DispatchNotifier,
    @InjectQueue(DISPATCH_QUEUE) private readonly queue: Queue<RoundJobData>,
  ) {}

  /** Membuka ronde: order → WAITING_DRIVER, posting ke grup, dan jadwal penutupan di BullMQ. */
  async openRound(input: OpenRoundInput): Promise<OpenedRound> {
    this.assertBotReady();
    const windowSec = input.windowSec ?? (await this.settings.getValues())['dispatch.windowSec'];
    const opened = await this.insertRound(input, windowSec);

    const messageId = await this.notifier.postRound(opened);
    if (messageId === null) {
      await this.abortRound(opened);
      throw new BadGatewayException({
        code: ERROR_CODES.BOT_UNAVAILABLE,
        message: 'Gagal memposting ke grup order. Periksa bot Telegram lalu coba lagi.',
      });
    }
    await this.prisma.dispatchRound.update({
      where: { id: opened.roundId },
      data: { telegramMessageId: messageId },
    });
    await this.schedule(JOB_CLOSE_ROUND, 'close', opened.roundId, windowSec);
    await this.notifier.roundOpened(opened);
    return opened;
  }

  /** Minat driver dari tombol AMBIL. Idempoten: menekan dua kali tidak menggandakan minat. */
  async recordInterest(
    driverId: string,
    roundId: string,
    now = new Date(),
  ): Promise<InterestOutcome> {
    const round = await this.prisma.dispatchRound.findUnique({
      where: { id: roundId },
      select: { status: true, closesAt: true, orderId: true },
    });
    if (!round || round.status !== 'OPEN' || (round.closesAt && round.closesAt <= now)) {
      return { status: 'ROUND_CLOSED' };
    }
    const driver = await this.prisma.driver.findUnique({ where: { id: driverId } });
    if (!driver?.zoneId || driver.workStatus !== 'READY' || !canOperate(driver.accountStatus)) {
      return { status: 'NOT_READY' };
    }
    if ((await this.candidates.excludedFor(this.prisma, round.orderId)).has(driverId)) {
      return { status: 'EXCLUDED' };
    }
    return this.addInterest(roundId, driverId, driver.zoneId);
  }

  private async addInterest(
    roundId: string,
    driverId: string,
    zoneId: string,
  ): Promise<InterestOutcome> {
    let created = true;
    try {
      await this.prisma.dispatchInterest.create({
        data: { roundId, driverId, zoneIdAtTap: zoneId },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      created = false;
    }
    const count = await this.prisma.dispatchInterest.count({ where: { roundId } });
    if (!created) return { status: 'ALREADY', count };

    if (count === 1) {
      const fastSec = (await this.settings.getValues())['dispatch.fastAssignSec'];
      await this.schedule(JOB_FAST_ASSIGN, 'fast', roundId, fastSec);
    }
    this.notifier.interestAdded(roundId, driverId, count);
    return { status: 'RECORDED', count };
  }

  /**
   * Mencatat bahwa dispatch menyerah tanpa membuka ronde (mis. posting ke grup gagal): satu ronde
   * EXPIRED pada percobaan terakhir membuat order tampil NO_DRIVER, bukan menggantung tanpa penjelasan.
   */
  async recordGaveUp(orderId: string, reason: string): Promise<void> {
    await this.prisma.dispatchRound.create({
      data: {
        orderId,
        mode: 'AUTO',
        status: 'EXPIRED',
        attempt: MAX_AUTO_ATTEMPTS,
        closedAt: new Date(),
        reason,
      },
    });
  }

  private assertBotReady(): void {
    if (!this.telegram.enabled) {
      throw new ServiceUnavailableException({
        code: ERROR_CODES.BOT_NOT_CONFIGURED,
        message: 'Bot Telegram belum dikonfigurasi (TELEGRAM_BOT_TOKEN kosong).',
      });
    }
    if (this.telegram.orderGroupId === null) {
      throw new ServiceUnavailableException({
        code: ERROR_CODES.ORDER_GROUP_NOT_CONFIGURED,
        message: 'Grup order belum dikonfigurasi (TELEGRAM_ORDER_GROUP_ID kosong).',
      });
    }
  }

  private async insertRound(input: OpenRoundInput, windowSec: number): Promise<OpenedRound> {
    const attempt = input.attempt ?? 1;
    const closesAt = new Date(Date.now() + windowSec * MS_PER_SECOND);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const order = await this.claimOrder(tx, input);
        const round = await tx.dispatchRound.create({
          data: { orderId: input.orderId, mode: 'AUTO', attempt, closesAt },
          select: { id: true },
        });
        return {
          roundId: round.id,
          orderId: input.orderId,
          attempt,
          closesAt,
          windowSec,
          fromStatus: order,
        };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict(
          ERROR_CODES.DISPATCH_ALREADY_OPEN,
          'Order ini sedang mencari driver (ronde masih terbuka).',
        );
      }
      throw error;
    }
  }

  /** Memeriksa order boleh didispatch, memindahkannya ke WAITING_DRIVER, dan mencatat riwayat. */
  private async claimOrder(
    tx: Prisma.TransactionClient,
    input: OpenRoundInput,
  ): Promise<OrderStatus> {
    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      select: { status: true, prepayRequired: true, prepaidConfirmed: true },
    });
    if (!order) throw orderNotFound();
    assertDispatchable(order);
    if (order.status === 'CONFIRMED') {
      const { count } = await tx.order.updateMany({
        where: { id: input.orderId, status: 'CONFIRMED' },
        data: { status: 'WAITING_DRIVER', statusChangedAt: new Date() },
      });
      if (count === 0)
        throw conflict(
          ERROR_CODES.ORDER_STATUS_INVALID,
          'Status order baru saja berubah, muat ulang',
        );
    }
    await recordOrderEvent(tx, {
      orderId: input.orderId,
      fromStatus: order.status,
      toStatus: 'WAITING_DRIVER',
      actorType: input.actor.type === 'ADMIN' ? 'ADMIN' : 'SYSTEM',
      actorId: input.actor.type === 'ADMIN' ? input.actor.userId : null,
      note: input.note ?? `Mencari driver (ronde ${input.attempt ?? 1})`,
    });
    return order.status;
  }

  /** Membatalkan ronde yang gagal diposting; order yang tadinya CONFIRMED dikembalikan ke CONFIRMED. */
  private async abortRound(opened: OpenedRound): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.dispatchRound.updateMany({
        where: { id: opened.roundId, status: 'OPEN' },
        data: {
          status: 'CANCELLED',
          closedAt: new Date(),
          reason: 'Gagal memposting ke grup order',
        },
      });
      if (opened.fromStatus !== 'CONFIRMED') return;
      await tx.order.updateMany({
        where: { id: opened.orderId, status: 'WAITING_DRIVER' },
        data: { status: 'CONFIRMED', statusChangedAt: new Date() },
      });
      await recordOrderEvent(tx, {
        orderId: opened.orderId,
        fromStatus: 'WAITING_DRIVER',
        toStatus: 'CONFIRMED',
        actorType: 'SYSTEM',
        actorId: null,
        note: 'Gagal memposting ke grup order; dikembalikan ke Dikonfirmasi',
      });
    });
  }

  /** Mengantrekan job tertunda. Gagal mengantre tidak menggagalkan ronde: penyapu menutupnya nanti. */
  private async schedule(
    name: string,
    kind: 'close' | 'fast',
    roundId: string,
    delaySec: number,
  ): Promise<void> {
    try {
      await this.queue.add(
        name,
        { roundId },
        { delay: delaySec * MS_PER_SECOND, jobId: roundJobId(kind, roundId) },
      );
    } catch (error) {
      this.logger.error(`Gagal menjadwalkan job ${name} untuk ronde ${roundId}: ${String(error)}`);
    }
  }
}
