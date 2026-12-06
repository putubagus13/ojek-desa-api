import { Module } from '@nestjs/common';
import { DispatchModule } from '../dispatch/dispatch.module';
import { DriversModule } from '../drivers/drivers.module';
import { TelegramModule } from '../telegram/telegram.module';
import { DispatchBotHandlers } from './dispatch-bot.handlers';
import { DriverBotHandlers } from './driver-bot.handlers';
import { DriverBotService } from './driver-bot.service';

@Module({
  imports: [DispatchModule, DriversModule, TelegramModule],
  providers: [DriverBotHandlers, DispatchBotHandlers, DriverBotService],
})
export class DriverBotModule {}
