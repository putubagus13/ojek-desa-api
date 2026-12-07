import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ServiceHours, isServiceOpen } from '../service-hours/service-hours.rules';
import { ServiceHoursService } from '../service-hours/service-hours.service';
import { canOperate } from './driver-account.rules';
import { DRIVER_INCLUDE, DriverRow } from './driver-mapper';
import { DriverRealtimeService } from './driver-realtime.service';
import { WorkAction, WorkRefusal, applyWorkAction } from './driver-work.rules';

export type WorkOutcome =
  | { ok: true; driver: DriverRow }
  | { ok: false; reason: WorkRefusal | 'NOT_ACTIVE' | 'CHANGED' }
  /** ON di luar jam layanan; membawa jam layanan untuk pesan penolakan. */
  | { ok: false; reason: 'CLOSED'; hours: ServiceHours };

/**
 * Perubahan status kerja driver dari bot (FR-DRV-04). Aturannya ada di `applyWorkAction`; di sini
 * hanya membaca, menulis bersyarat (status yang dibaca harus masih berlaku), dan mengabarkan dashboard.
 */
@Injectable()
export class DriverWorkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly live: DriverRealtimeService,
    private readonly serviceHours: ServiceHoursService,
  ) {}

  /** Daftar zona untuk tombol ON/pindah di bot, urut kode. */
  listZones(): Promise<{ id: string; code: string; name: string }[]> {
    return this.prisma.zone.findMany({
      select: { id: true, code: true, name: true },
      orderBy: { code: 'asc' },
    });
  }

  findByTelegram(telegramUserId: bigint): Promise<DriverRow | null> {
    return this.prisma.driver.findUnique({ where: { telegramUserId }, include: DRIVER_INCLUDE });
  }

  /** Mengubah status kerja. Semua tombol bot berakhir di sini, termasuk yang ditekan dua kali. */
  async apply(driver: DriverRow, action: WorkAction, now = new Date()): Promise<WorkOutcome> {
    if (!canOperate(driver.accountStatus)) return { ok: false, reason: 'NOT_ACTIVE' };

    const result = applyWorkAction(driver, action, now);
    if (!result.ok) return result;
    if (action.type === 'GO_ON') {
      const hours = await this.serviceHours.hours();
      if (!isServiceOpen(now, hours)) return { ok: false, reason: 'CLOSED', hours };
    }

    const { count } = await this.prisma.driver.updateMany({
      where: {
        id: driver.id,
        accountStatus: 'ACTIVE',
        workStatus: driver.workStatus,
        zoneId: driver.zoneId,
      },
      data: {
        workStatus: result.next.workStatus,
        zoneId: result.next.zoneId,
        readySince: result.next.readySince,
        headingToZone: false,
        idleAskedAt: null,
        lastActivityAt: now,
      },
    });
    if (count === 0) return { ok: false, reason: 'CHANGED' };

    const updated = await this.prisma.driver.findUniqueOrThrow({
      where: { id: driver.id },
      include: DRIVER_INCLUDE,
    });
    this.live.statusChanged(updated);
    return { ok: true, driver: updated };
  }

  /** Mencatat aktivitas tanpa mengubah status (membuka menu); dasar job "masih standby?" (FR-DRV-07); aktivitas juga menjawab pertanyaan yang sedang menunggu. */
  async touch(driverId: string, now = new Date()): Promise<void> {
    await this.prisma.driver.updateMany({
      where: { id: driverId },
      data: { lastActivityAt: now, idleAskedAt: null },
    });
  }
}
