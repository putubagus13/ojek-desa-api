import { BadRequestException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { LatLng } from '../../common/utils/coordinates';
import { DistancesService } from '../landmarks/distances.service';
import { RoutingService } from '../routing/routing.service';
import { DistanceEndpoint } from './dto/locations.dto';

const twoLandmarks = (): BadRequestException =>
  new BadRequestException({
    code: 'VALIDATION_ERROR',
    message: 'Dua patokan memakai jarak antar patokan, bukan jarak otomatis',
  });

const autoDistanceUnavailable = (): UnprocessableEntityException =>
  new UnprocessableEntityException({
    code: ERROR_CODES.AUTO_DISTANCE_UNAVAILABLE,
    message: 'Jarak otomatis hanya tersedia dengan gateway peta. Isi jarak secara manual.',
  });

const routeUnreachable = (): UnprocessableEntityException =>
  new UnprocessableEntityException({
    code: ERROR_CODES.ROUTE_UNREACHABLE,
    message: 'Tidak ada rute jalan antara kedua titik. Periksa titiknya atau isi jarak manual.',
  });

/**
 * Jarak rute motor antara dua titik bebas, atau titik bebas dan patokan, lewat gateway peta.
 * Dua patokan memakai tabel jarak antar patokan (ADR-0012), bukan layanan ini.
 */
@Injectable()
export class RouteDistanceService {
  constructor(
    private readonly routing: RoutingService,
    private readonly landmarks: DistancesService,
  ) {}

  /**
   * @returns jarak dari `from` ke `to` dalam meter bulat.
   * @throws BadRequestException bila kedua ujung patokan.
   * @throws UnprocessableEntityException `AUTO_DISTANCE_UNAVAILABLE` bila provider bukan `maps`,
   *   atau `ROUTE_UNREACHABLE` bila kedua titik tidak terhubung lewat jalan.
   * @throws BadGatewayException `ROUTING_UNAVAILABLE` bila gateway gagal (dari `RoutingService`).
   */
  async distanceBetween(from: DistanceEndpoint, to: DistanceEndpoint): Promise<number> {
    if ('landmarkId' in from && 'landmarkId' in to) throw twoLandmarks();
    if (this.routing.gatewayUrl() === null) throw autoDistanceUnavailable();
    const points = [await this.pointOf(from), await this.pointOf(to)];
    const meters = (await this.routing.distanceMatrix(points))[0]?.[1];
    if (meters === null || meters === undefined) throw routeUnreachable();
    return meters;
  }

  private async pointOf(endpoint: DistanceEndpoint): Promise<LatLng> {
    if (!('landmarkId' in endpoint)) return { lat: endpoint.lat, lng: endpoint.lng };
    const { lat, lng } = await this.landmarks.findLandmark(endpoint.landmarkId);
    return { lat, lng };
  }
}
