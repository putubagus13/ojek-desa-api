import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { QueueModule } from '../queue/queue.module';
import { TelegramModule } from '../telegram/telegram.module';
import { HealthController } from './health.controller';
import { TelegramHealthIndicator } from '../telegram/telegram.health';
import { PrismaHealthIndicator } from './prisma.health';
import { RedisHealthIndicator } from './redis.health';

@Module({
  imports: [TerminusModule.forRoot({ errorLogStyle: 'json' }), TelegramModule, QueueModule],
  controllers: [HealthController],
  providers: [PrismaHealthIndicator, RedisHealthIndicator, TelegramHealthIndicator],
})
export class HealthModule {}
