import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Env } from '../../config/env.schema';
import { DISPATCH_QUEUE } from './queue.constants';
import { redisConnectionFromUrl } from './redis-connection';

const RETRY_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = 1_000;
const KEEP_DONE_SECONDS = 3_600;
const KEEP_FAILED_SECONDS = 7 * 24 * 3_600;

/**
 * Redis + BullMQ. Job tertunda disimpan di Redis, jadi jendela minat yang sedang berjalan tetap
 * ditutup setelah API restart (NFR-02). `prefix` memisahkan lingkungan yang berbagi satu Redis.
 */
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        connection: redisConnectionFromUrl(config.get('REDIS_URL', { infer: true })),
        prefix: config.get('QUEUE_PREFIX', { infer: true }),
      }),
    }),
    BullModule.registerQueue({
      name: DISPATCH_QUEUE,
      defaultJobOptions: {
        attempts: RETRY_ATTEMPTS,
        backoff: { type: 'exponential', delay: RETRY_BACKOFF_MS },
        removeOnComplete: { age: KEEP_DONE_SECONDS },
        removeOnFail: { age: KEEP_FAILED_SECONDS },
      },
    }),
  ],
  exports: [BullModule],
})
export class QueueModule {}
