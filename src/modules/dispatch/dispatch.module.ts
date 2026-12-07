import { Module } from '@nestjs/common';
import { DriversModule } from '../drivers/drivers.module';
import { OrdersModule } from '../orders/orders.module';
import { QueueModule } from '../queue/queue.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { ServiceHoursModule } from '../service-hours/service-hours.module';
import { SettingsModule } from '../settings/settings.module';
import { TelegramModule } from '../telegram/telegram.module';
import { DispatchCandidatesService } from './dispatch-candidates.service';
import { DispatchCloseService } from './dispatch-close.service';
import { DispatchNotifier } from './dispatch-notifier.service';
import { DispatchRoundService } from './dispatch-round.service';
import { DispatchSweeper } from './dispatch-sweeper.service';
import { DispatchController } from './dispatch.controller';
import { DispatchModeController } from './dispatch-mode.controller';
import { DispatchModeService } from './dispatch-mode.service';
import { DispatchManualService } from './dispatch-manual.service';
import { DispatchReassignService } from './dispatch-reassign.service';
import { ManualDispatchController } from './manual-dispatch.controller';
import { DispatchProcessor } from './dispatch.processor';
import { ScheduledDispatchService } from './scheduled-dispatch.service';
import { DriverOrderService } from './driver-order.service';

@Module({
  imports: [
    DriversModule,
    OrdersModule,
    QueueModule,
    RealtimeModule,
    ServiceHoursModule,
    SettingsModule,
    TelegramModule,
  ],
  controllers: [DispatchController, ManualDispatchController, DispatchModeController],
  providers: [
    DispatchCandidatesService,
    DispatchRoundService,
    DispatchCloseService,
    DispatchNotifier,
    DriverOrderService,
    DispatchManualService,
    DispatchModeService,
    DispatchReassignService,
    DispatchProcessor,
    DispatchSweeper,
    ScheduledDispatchService,
  ],
  exports: [DispatchRoundService, DispatchCandidatesService, DispatchNotifier, DriverOrderService],
})
export class DispatchModule {}
