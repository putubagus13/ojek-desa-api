import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { TelegramModule } from '../telegram/telegram.module';
import { HealthController } from './health.controller';
import { TelegramHealthIndicator } from '../telegram/telegram.health';
import { PrismaHealthIndicator } from './prisma.health';

@Module({
  imports: [TerminusModule.forRoot({ errorLogStyle: 'json' }), TelegramModule],
  controllers: [HealthController],
  providers: [PrismaHealthIndicator, TelegramHealthIndicator],
})
export class HealthModule {}
