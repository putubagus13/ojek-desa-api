import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module';
import { LandmarksModule } from '../landmarks/landmarks.module';
import { SettingsModule } from '../settings/settings.module';
import { TariffModule } from '../tariff/tariff.module';
import { OrderActionsService } from './order-actions.service';
import { OrderEditService } from './order-edit.service';
import { OrderRouteResolver } from './order-route.resolver';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [CustomersModule, LandmarksModule, SettingsModule, TariffModule],
  controllers: [OrdersController],
  providers: [OrdersService, OrderActionsService, OrderEditService, OrderRouteResolver],
  exports: [OrdersService],
})
export class OrdersModule {}
