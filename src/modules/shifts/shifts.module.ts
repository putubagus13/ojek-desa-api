import { Module } from '@nestjs/common';
import { ShiftsController } from './shifts.controller';
import { ShiftsService } from './shifts.service';

@Module({
  controllers: [ShiftsController],
  providers: [ShiftsService],
  // AuthService memakainya untuk menampilkan shift aktif di `/auth/me`.
  exports: [ShiftsService],
})
export class ShiftsModule {}
