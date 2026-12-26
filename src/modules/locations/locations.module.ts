import { Module } from '@nestjs/common';
import { LandmarksModule } from '../landmarks/landmarks.module';
import { RoutingModule } from '../routing/routing.module';
import { GeocodeService } from './geocode.service';
import { LocationsService } from './locations.service';
import { MapLinksController } from './map-links.controller';
import { RouteDistanceService } from './route-distance.service';
import { RouteDistancesController } from './route-distances.controller';

/** Link peta dan jarak otomatis untuk titik bebas pada order (FR-ORD-11, ADR-0025). */
@Module({
  imports: [RoutingModule, LandmarksModule],
  controllers: [MapLinksController, RouteDistancesController],
  providers: [LocationsService, GeocodeService, RouteDistanceService],
})
export class LocationsModule {}
