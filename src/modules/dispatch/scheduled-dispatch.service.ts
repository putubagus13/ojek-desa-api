import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { isScheduledDispatchDue } from '../orders/order-schedule.rules';
import { SettingsService } from '../settings/settings.service';
import { TelegramService } from '../telegram/telegram.service';
import { DispatchRoundService } from './dispatch-round.service';

/** Order terjadwal diperiksa tiap 30 detik; batas dalam menit sehingga selisih beberapa detik tidak berarti. */
export const SCHEDULED_SCAN_INTERVAL_MS = 30_000;
const SECONDS_PER_MINUTE = 60;
/** Batas ronde baru per putaran supaya banyak order terjadwal tidak membanjiri grup sekaligus. */
const MAX_OPENED_PER_SCAN = 20;
/**
 * Jeda sebelum mencoba lagi order yang gagal diposting ke grup (ronde dibatalkan, order tetap `CONFIRMED`).
 * Tanpa jeda, bot yang mati menambah ronde dan riwayat baru tiap 30 detik.
 */
export const SCHEDULED_RETRY_BACKOFF_MS = 5 * 60_000;

/**
 * Membuka dispatch otomatis untuk order terjadwal pada waktunya (FR-ORD-10): `dispatch.scheduledLeadMin`
 * menit sebelum jemput, dengan jendela minat `dispatch.scheduledWindowMin`. Hanya order `CONFIRMED` yang
 * belum pernah punya ronde yang berjalan, jadi order yang sudah ditangani admin (atau sudah `NO_DRIVER`)
 * tidak dibuka lagi. Ronde `CANCELLED` berarti posting ke grup gagal; itu dicoba lagi setelah jeda.
 * Memakai jalur pembukaan ronde yang sama dengan admin; dua instance serentak aman karena satu order
 * hanya bisa berpindah `CONFIRMED → WAITING_DRIVER` sekali (yang kalah mendapat konflik dan dilewati).
 */
@Injectable()
export class ScheduledDispatchService {
  private readonly logger = new Logger(ScheduledDispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly telegram: TelegramService,
    private readonly rounds: DispatchRoundService,
  ) {}

  @Interval(SCHEDULED_SCAN_INTERVAL_MS)
  async scheduledScan(): Promise<void> {
    try {
      await this.openDue();
    } catch (error) {
      // Putaran berikutnya mencoba lagi; satu kegagalan tidak boleh mematikan proses.
      this.logger.error(`Pemindaian order terjadwal gagal: ${String(error)}`);
    }
  }

  /** Membuka ronde untuk order terjadwal yang sudah waktunya; mengembalikan jumlah ronde yang terbuka. */
  async openDue(now = new Date()): Promise<number> {
    if (!this.telegram.enabled || this.telegram.orderGroupId === null) return 0;
    const values = await this.settings.getValues();
    const leadMin = values['dispatch.scheduledLeadMin'];
    const windowSec = values['dispatch.scheduledWindowMin'] * SECONDS_PER_MINUTE;

    const candidates = await this.prisma.order.findMany({
      where: {
        status: 'CONFIRMED',
        scheduledAt: { not: null },
        rounds: {
          none: {
            OR: [
              { status: { not: 'CANCELLED' } },
              { closedAt: { gt: new Date(now.getTime() - SCHEDULED_RETRY_BACKOFF_MS) } },
            ],
          },
        },
        OR: [{ prepayRequired: false }, { prepaidConfirmed: true }],
      },
      orderBy: { scheduledAt: 'asc' },
      select: { id: true, scheduledAt: true },
    });
    const due = candidates
      .filter(
        (order) => order.scheduledAt && isScheduledDispatchDue(order.scheduledAt, now, leadMin),
      )
      .slice(0, MAX_OPENED_PER_SCAN);

    let opened = 0;
    for (const order of due) {
      if (await this.tryOpen(order.id, windowSec)) opened += 1;
    }
    return opened;
  }

  private async tryOpen(orderId: string, windowSec: number): Promise<boolean> {
    try {
      await this.rounds.openRound({
        orderId,
        actor: { type: 'SYSTEM' },
        windowSec,
        note: 'Dispatch terjadwal dibuka otomatis (ronde 1)',
      });
      return true;
    } catch (error) {
      // Konflik = sudah ditangani (admin menekan lebih dulu atau instance lain); sisanya dicoba lagi nanti.
      if (!(error instanceof ConflictException)) {
        this.logger.warn(`Dispatch terjadwal order ${orderId} gagal dibuka: ${String(error)}`);
      }
      return false;
    }
  }
}
