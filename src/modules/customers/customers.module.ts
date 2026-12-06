import { Module } from '@nestjs/common';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';

@Module({
  controllers: [CustomersController],
  providers: [CustomersService],
  // OrdersService membuat customer otomatis saat order pertama.
  exports: [CustomersService],
})
export class CustomersModule {}
