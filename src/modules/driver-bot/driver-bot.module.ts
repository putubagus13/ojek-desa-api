import { Module } from '@nestjs/common';
import { DriversModule } from '../drivers/drivers.module';
import { TelegramModule } from '../telegram/telegram.module';
import { DriverBotHandlers } from './driver-bot.handlers';
import { DriverBotService } from './driver-bot.service';

@Module({
  imports: [DriversModule, TelegramModule],
  providers: [DriverBotHandlers, DriverBotService],
})
export class DriverBotModule {}
