import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module';
import { TELEGRAM_BOT_OPTIONS, TelegramBotOptions } from './telegram.constants';
import { TelegramController } from './telegram.controller';
import { TelegramService } from './telegram.service';

@Module({
  imports: [RealtimeModule],
  controllers: [TelegramController],
  providers: [
    { provide: TELEGRAM_BOT_OPTIONS, useValue: {} satisfies TelegramBotOptions },
    TelegramService,
  ],
  exports: [TelegramService],
})
export class TelegramModule {}
