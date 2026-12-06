import { Injectable } from '@nestjs/common';
import { RealtimeService } from '../realtime/realtime.service';
import { DriverRow } from './driver-mapper';

/**
 * Menerjemahkan perubahan driver menjadi event realtime. Dipanggil setelah transaksi commit.
 * Payload sengaja tidak memuat nomor telepon: room driver juga dibaca COORDINATOR.
 */
@Injectable()
export class DriverRealtimeService {
  constructor(private readonly realtime: RealtimeService) {}

  statusChanged(
    driver: Pick<DriverRow, 'id' | 'workStatus' | 'zoneId' | 'readySince' | 'lastActivityAt'>,
  ): void {
    this.realtime.emit('driver.status_changed', {
      driverId: driver.id,
      workStatus: driver.workStatus,
      zoneId: driver.zoneId,
      readySince: driver.readySince?.toISOString() ?? null,
      lastActivityAt: driver.lastActivityAt?.toISOString() ?? null,
    });
  }

  updated(driver: Pick<DriverRow, 'id' | 'accountStatus'>): void {
    this.realtime.emit('driver.updated', {
      driverId: driver.id,
      accountStatus: driver.accountStatus,
    });
  }
}
