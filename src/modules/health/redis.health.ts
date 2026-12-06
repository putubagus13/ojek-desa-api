import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { HealthIndicatorResult, HealthIndicatorService } from '@nestjs/terminus';
import { Queue } from 'bullmq';
import { DISPATCH_QUEUE } from '../queue/queue.constants';

const HEALTH_TIMEOUT_MS = 2_000;

/**
 * Cek Redis lewat koneksi antrean yang sama dengan yang dipakai dispatch. Koneksi BullMQ dibuat tanpa
 * batas percobaan ulang (syarat worker), jadi perintah ke Redis yang mati akan menggantung: dibatasi waktu.
 */
@Injectable()
export class RedisHealthIndicator {
  private readonly logger = new Logger(RedisHealthIndicator.name);

  constructor(
    private readonly indicatorService: HealthIndicatorService,
    @InjectQueue(DISPATCH_QUEUE) private readonly queue: Queue,
  ) {}

  async isHealthy(key: string): Promise<HealthIndicatorResult> {
    const indicator = this.indicatorService.check(key);
    try {
      await withTimeout(this.queue.getJobCounts('waiting'), HEALTH_TIMEOUT_MS);
      return indicator.up();
    } catch (error) {
      // Pesan galat Redis memuat host dan port; endpoint ini publik, jadi hanya masuk log.
      this.logger.error(`Cek Redis gagal: ${error instanceof Error ? error.message : 'unknown'}`);
      return indicator.down();
    }
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Redis tidak menjawab dalam ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
