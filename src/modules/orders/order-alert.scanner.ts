import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { OrderAlertTracker } from './order-alert.tracker';
import { cardAlert, isNoDriver } from './order-alert.rules';

/** Alert dihitung dari lama di status, jadi harus dipindai berkala; 30 detik cukup untuk batas dalam menit. */
export const ALERT_SCAN_INTERVAL_MS = 30_000;

@Injectable()
export class OrderAlertScanner {
  private readonly logger = new Logger(OrderAlertScanner.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly tracker: OrderAlertTracker,
  ) {}

  @Interval(ALERT_SCAN_INTERVAL_MS)
  async scheduledScan(): Promise<void> {
    try {
      await this.scan();
    } catch (error) {
      // Pemindaian berikutnya akan mencoba lagi; kegagalan satu putaran tidak boleh mematikan proses.
      this.logger.error(`Pemindaian alert gagal: ${String(error)}`);
    }
  }

  /** Mengevaluasi semua order yang statusnya punya batas waktu dan menyelaraskan alert-nya. */
  async scan(now = new Date()): Promise<void> {
    const settings = await this.settings.getValues();
    const thresholds = {
      notHeadingMin: settings['alert.notHeadingMin'],
      noPickupMin: settings['alert.noPickupMin'],
    };
    const orders = await this.prisma.order.findMany({
      where: { status: { in: ['ASSIGNED', 'HEADING_PICKUP', 'WAITING_DRIVER'] } },
      select: {
        id: true,
        dailyNumber: true,
        status: true,
        statusChangedAt: true,
        rounds: { orderBy: { opensAt: 'desc' }, take: 1, select: { status: true, attempt: true } },
      },
    });

    for (const order of orders) {
      const noDriver = isNoDriver(order.status, order.rounds[0]);
      this.tracker.sync(
        order.id,
        order.dailyNumber,
        cardAlert({ ...order, noDriver }, now, thresholds),
      );
    }
    this.tracker.clearMissing(new Set(orders.map((order) => order.id)));
  }
}
