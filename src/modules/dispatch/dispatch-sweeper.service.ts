import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DispatchCloseService } from './dispatch-close.service';

/** Jarak antar penyapuan ronde yang job penutupnya hilang. */
export const SWEEP_INTERVAL_MS = 15_000;

/**
 * Jaring pengaman untuk job BullMQ: bila Redis dikosongkan atau job hilang, ronde OPEN yang sudah lewat
 * `closesAt` tetap ditutup. Dijalankan juga sekali saat start, untuk ronde yang tertinggal selama API mati.
 */
@Injectable()
export class DispatchSweeper implements OnApplicationBootstrap {
  private readonly logger = new Logger(DispatchSweeper.name);

  constructor(private readonly closer: DispatchCloseService) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.sweep();
  }

  @Interval(SWEEP_INTERVAL_MS)
  async sweep(): Promise<void> {
    try {
      const closed = await this.closer.closeOverdue();
      if (closed > 0) this.logger.warn(`${closed} ronde yang terlambat ditutup oleh penyapu`);
    } catch (error) {
      this.logger.error(`Penyapuan ronde gagal: ${String(error)}`);
    }
  }
}
