import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { localDateKey } from '../orders/order-code';
import { SettingsService } from '../settings/settings.service';
import { LiveDriver } from './dto/drivers.dto';
import { compareLiveDrivers } from './driver-live.rules';
import { DRIVER_INCLUDE, toLiveDriver } from './driver-mapper';

/** Panel driver (FR-DRV-05): hanya driver ACTIVE, tanpa nomor telepon. */
@Injectable()
export class DriverLiveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async list(now = new Date()): Promise<LiveDriver[]> {
    const rows = await this.prisma.driver.findMany({
      where: { accountStatus: 'ACTIVE' },
      include: DRIVER_INCLUDE,
    });
    const settings = await this.settings.getValues();
    const counts = await this.prisma.order.groupBy({
      by: ['driverId'],
      where: {
        driverId: { in: rows.map((row) => row.id) },
        dateKey: localDateKey(now, settings['app.timezone']),
      },
      _count: { _all: true },
    });
    const todayOf = new Map(counts.map((entry) => [entry.driverId, entry._count._all]));

    return rows
      .sort(compareLiveDrivers)
      .map((row) => toLiveDriver(row, todayOf.get(row.id) ?? 0, now));
  }
}
