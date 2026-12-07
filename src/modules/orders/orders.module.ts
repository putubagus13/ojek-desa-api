import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module';
import { DriversModule } from '../drivers/drivers.module';
import { LandmarksModule } from '../landmarks/landmarks.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { ServiceHoursModule } from '../service-hours/service-hours.module';
import { SettingsModule } from '../settings/settings.module';
import { TariffModule } from '../tariff/tariff.module';
import { TelegramModule } from '../telegram/telegram.module';
import { OrderActionsService } from './order-actions.service';
import { OrderAlertScanner } from './order-alert.scanner';
import { OrderAlertTracker } from './order-alert.tracker';
import { OrderEditService } from './order-edit.service';
import { OrderRatingService } from './order-rating.service';
import { OrderRealtimeService } from './order-realtime.service';
import { OrderReleaseService } from './order-release.service';
import { OrderRouteResolver } from './order-route.resolver';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [
    CustomersModule,
    DriversModule,
    LandmarksModule,
    RealtimeModule,
    ServiceHoursModule,
    SettingsModule,
    TariffModule,
    TelegramModule,
  ],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    OrderActionsService,
    OrderEditService,
    OrderRouteResolver,
    OrderRealtimeService,
    OrderReleaseService,
    OrderRatingService,
    OrderAlertTracker,
    OrderAlertScanner,
  ],
  exports: [OrdersService, OrderRealtimeService],
})
export class OrdersModule {}
