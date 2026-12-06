import { Module } from '@nestjs/common';
import { RoutingModule } from '../routing/routing.module';
import { DistancesController } from './distances.controller';
import { DistancesService } from './distances.service';
import { LandmarksController } from './landmarks.controller';
import { LandmarksService } from './landmarks.service';

@Module({
  imports: [RoutingModule],
  // DistancesController punya rute `landmarks/distances/recompute`; didaftarkan setelah LandmarksController
  // karena `PATCH landmarks/:id` tidak bentrok dengan metode POST/GET miliknya.
  controllers: [LandmarksController, DistancesController],
  providers: [LandmarksService, DistancesService],
  // TariffService memakai jarak antar patokan untuk quote.
  exports: [DistancesService],
})
export class LandmarksModule {}
