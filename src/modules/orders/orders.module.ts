import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module';
import { LandmarksModule } from '../landmarks/landmarks.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { SettingsModule } from '../settings/settings.module';
import { TariffModule } from '../tariff/tariff.module';
import { OrderActionsService } from './order-actions.service';
import { OrderAlertScanner } from './order-alert.scanner';
import { OrderAlertTracker } from './order-alert.tracker';
import { OrderEditService } from './order-edit.service';
import { OrderRealtimeService } from './order-realtime.service';
import { OrderRouteResolver } from './order-route.resolver';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [CustomersModule, LandmarksModule, RealtimeModule, SettingsModule, TariffModule],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    OrderActionsService,
    OrderEditService,
    OrderRouteResolver,
    OrderRealtimeService,
    OrderAlertTracker,
    OrderAlertScanner,
  ],
  exports: [OrdersService],
})
export class OrdersModule {}
