import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { localDateKey } from '../orders/order-code';
import { claimDailyJob } from '../service-hours/job-run';
import { dueCloseJobs } from '../service-hours/service-hours.rules';
import { ServiceHoursService } from '../service-hours/service-hours.service';
import { TelegramService } from '../telegram/telegram.service';
import { closeReminderMessage, closedNotice } from './driver-jobs.messages';
import { DriverRealtimeService } from './driver-realtime.service';

/** Pemindaian tiap menit; jam layanan dalam menit, jadi selisih sampai satu menit tidak berarti. */
export const CLOSING_SCAN_INTERVAL_MS = 60_000;
const REMINDER_JOB = 'driver-close-reminder';

/**
 * Jam tutup layanan (FR-DRV-08): pengingat 15 menit sebelum tutup, lalu semua driver yang tidak sedang
 * mengantar menjadi `OFF`. Pengingat tidak idempoten, jadi dijaga klaim harian (`JobRun`). Penutupan
 * idempoten (hanya mengubah driver yang belum `OFF`) dan tidak butuh klaim: bila terlewat (API mati
 * saat jam tutup) putaran berikutnya menyusul. Driver `BUSY` menyelesaikan order dulu, lalu otomatis
 * `OFF` karena layanan sudah tutup (lihat `releasedState`).
 */
@Injectable()
export class DriverClosingService {
  private readonly logger = new Logger(DriverClosingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly hours: ServiceHoursService,
    private readonly telegram: TelegramService,
    private readonly live: DriverRealtimeService,
  ) {}

  @Interval(CLOSING_SCAN_INTERVAL_MS)
  async scheduledRun(): Promise<void> {
    try {
      await this.run();
    } catch (error) {
      // Putaran berikutnya mencoba lagi; satu kegagalan tidak boleh mematikan proses.
      this.logger.error(`Job jam tutup gagal: ${String(error)}`);
    }
  }

  async run(now = new Date()): Promise<{ reminded: number; closed: number }> {
    const hours = await this.hours.hours();
    const due = dueCloseJobs(now, hours);
    let reminded = 0;
    let closed = 0;
    if (
      due.reminder &&
      (await claimDailyJob(this.prisma, REMINDER_JOB, localDateKey(now, hours.timeZone)))
    ) {
      reminded = await this.remind(hours.closeAt);
    }
    if (due.close) closed = await this.closeAll(now, hours.openAt);
    return { reminded, closed };
  }

  private async remind(closeAt: string): Promise<number> {
    const drivers = await this.prisma.driver.findMany({
      where: {
        accountStatus: 'ACTIVE',
        workStatus: { not: 'OFF' },
        telegramUserId: { not: null },
      },
      select: { telegramUserId: true, workStatus: true },
    });
    let sent = 0;
    for (const driver of drivers) {
      if (driver.telegramUserId === null) continue;
      const busy = driver.workStatus === 'BUSY';
      const id = await this.telegram.sendMessage(
        driver.telegramUserId,
        closeReminderMessage(closeAt, busy),
      );
      if (id !== null) sent += 1;
    }
    return sent;
  }

  private async closeAll(now: Date, openAt: string): Promise<number> {
    const drivers = await this.prisma.driver.findMany({
      where: {
        accountStatus: 'ACTIVE',
        workStatus: { in: ['READY', 'BREAK', 'UNRESPONSIVE'] },
      },
      select: { id: true, workStatus: true, telegramUserId: true },
    });
    let closed = 0;
    for (const driver of drivers) {
      const { count } = await this.prisma.driver.updateMany({
        where: { id: driver.id, workStatus: driver.workStatus },
        data: {
          workStatus: 'OFF',
          zoneId: null,
          readySince: null,
          headingToZone: false,
          idleAskedAt: null,
          lastActivityAt: now,
        },
      });
      if (count === 0) continue;
      closed += 1;
      this.live.statusChanged({
        id: driver.id,
        workStatus: 'OFF',
        zoneId: null,
        readySince: null,
        lastActivityAt: now,
      });
      if (driver.telegramUserId !== null) {
        await this.telegram.sendMessage(driver.telegramUserId, closedNotice(openAt));
      }
    }
    return closed;
  }
}
