import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { TelegramService } from '../telegram/telegram.service';
import { ServiceHoursService } from '../service-hours/service-hours.service';
import { buildCallback } from '../driver-bot/driver-callback';
import {
  IDLE_CONFIRM_LABEL,
  IDLE_OFF_LABEL,
  idleExpiredMessage,
  idleQuestionMessage,
} from './driver-jobs.messages';
import { idleAction } from './driver-idle.rules';
import { DriverRealtimeService } from './driver-realtime.service';

/** Pemindaian tiap menit; batas idle dalam menit, jadi selisih sampai satu menit tidak berarti. */
export const IDLE_SCAN_INTERVAL_MS = 60_000;

export type IdleAnswer = 'CONFIRMED' | 'RESTORED' | 'NOTHING';

/**
 * Job "masih standby?" (FR-DRV-07): driver `READY` yang lama tanpa aktivitas ditanya lewat DM; tanpa
 * jawaban dalam `driver.idleAnswerMin` menjadi `UNRESPONSIVE` (tidak ikut dispatch). Keputusan ada di
 * `idleAction`; di sini membaca, menulis bersyarat (keadaan yang dibaca harus masih berlaku, sehingga
 * aktivitas di tengah pemindaian menang), dan mengirim pesan setelahnya.
 */
@Injectable()
export class DriverIdleService {
  private readonly logger = new Logger(DriverIdleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly telegram: TelegramService,
    private readonly live: DriverRealtimeService,
    private readonly hours: ServiceHoursService,
  ) {}

  @Interval(IDLE_SCAN_INTERVAL_MS)
  async scheduledScan(): Promise<void> {
    try {
      await this.scan();
    } catch (error) {
      // Putaran berikutnya mencoba lagi; satu kegagalan tidak boleh mematikan proses.
      this.logger.error(`Pemindaian driver idle gagal: ${String(error)}`);
    }
  }

  async scan(now = new Date()): Promise<{ asked: number; expired: number }> {
    const values = await this.settings.getValues();
    const thresholds = {
      checkMin: values['driver.idleCheckMin'],
      answerMin: values['driver.idleAnswerMin'],
    };
    const drivers = await this.prisma.driver.findMany({
      where: { accountStatus: 'ACTIVE', workStatus: 'READY', telegramUserId: { not: null } },
    });
    let asked = 0;
    let expired = 0;
    for (const driver of drivers) {
      const action = idleAction(driver, now, thresholds);
      if (action === 'ASK' && (await this.ask(driver, now, thresholds.answerMin))) asked += 1;
      if (action === 'MARK_UNRESPONSIVE' && (await this.expire(driver))) expired += 1;
    }
    return { asked, expired };
  }

  /**
   * Jawaban tombol "Ya, masih standby". `UNRESPONSIVE` yang menjawab terlambat kembali `READY` di
   * zonanya (selama layanan buka); status lain hanya membersihkan pertanyaan.
   */
  async confirm(driverId: string, now = new Date()): Promise<IdleAnswer> {
    const driver = await this.prisma.driver.findUnique({ where: { id: driverId } });
    if (!driver || driver.accountStatus !== 'ACTIVE') return 'NOTHING';

    if (driver.workStatus === 'READY') {
      await this.prisma.driver.updateMany({
        where: { id: driverId, workStatus: 'READY' },
        data: { idleAskedAt: null, lastActivityAt: now },
      });
      return 'CONFIRMED';
    }
    if (driver.workStatus === 'UNRESPONSIVE' && driver.zoneId && (await this.hours.isOpen(now))) {
      const { count } = await this.prisma.driver.updateMany({
        where: { id: driverId, workStatus: 'UNRESPONSIVE' },
        data: { workStatus: 'READY', readySince: now, lastActivityAt: now, idleAskedAt: null },
      });
      if (count === 1) await this.publish(driverId);
      return count === 1 ? 'RESTORED' : 'NOTHING';
    }
    await this.prisma.driver.updateMany({ where: { id: driverId }, data: { idleAskedAt: null } });
    return 'NOTHING';
  }

  private async ask(
    driver: { id: string; telegramUserId: bigint | null; lastActivityAt: Date | null },
    now: Date,
    answerMin: number,
  ): Promise<boolean> {
    if (driver.telegramUserId === null) return false;
    const { count } = await this.prisma.driver.updateMany({
      where: { id: driver.id, workStatus: 'READY', lastActivityAt: driver.lastActivityAt },
      data: { idleAskedAt: now },
    });
    if (count === 0) return false;

    const sent = await this.telegram.sendMessage(
      driver.telegramUserId,
      idleQuestionMessage(answerMin),
      {
        reply_markup: {
          inline_keyboard: [
            [
              { text: IDLE_CONFIRM_LABEL, callback_data: buildCallback({ type: 'IDLE_OK' }) },
              { text: IDLE_OFF_LABEL, callback_data: buildCallback({ type: 'OFF' }) },
            ],
          ],
        },
      },
    );
    if (sent === null) {
      // Pertanyaan tidak sampai; jangan menghukum driver karena tidak menjawab yang tidak pernah diterimanya.
      await this.prisma.driver.updateMany({
        where: { id: driver.id },
        data: { idleAskedAt: null },
      });
      return false;
    }
    return true;
  }

  private async expire(driver: {
    id: string;
    telegramUserId: bigint | null;
    idleAskedAt: Date | null;
    lastActivityAt: Date | null;
  }): Promise<boolean> {
    const { count } = await this.prisma.driver.updateMany({
      where: {
        id: driver.id,
        workStatus: 'READY',
        idleAskedAt: driver.idleAskedAt,
        lastActivityAt: driver.lastActivityAt,
      },
      data: { workStatus: 'UNRESPONSIVE', readySince: null, idleAskedAt: null },
    });
    if (count === 0) return false;
    await this.publish(driver.id);
    if (driver.telegramUserId !== null) {
      await this.telegram.sendMessage(driver.telegramUserId, idleExpiredMessage());
    }
    return true;
  }

  private async publish(driverId: string): Promise<void> {
    const row = await this.prisma.driver.findUnique({
      where: { id: driverId },
      select: { id: true, workStatus: true, zoneId: true, readySince: true, lastActivityAt: true },
    });
    if (row) this.live.statusChanged(row);
  }
}
