import { HttpException } from '@nestjs/common';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { LatLng } from '../../common/utils/coordinates';
import { DistancesService } from '../landmarks/distances.service';
import { RoutingService } from '../routing/routing.service';
import { RouteDistanceService } from './route-distance.service';

const A = { lat: -5.230958, lng: 105.820786 };
const B = { lat: -5.236, lng: 105.825 };
const LANDMARK = { id: 'l-pasar', name: 'Pasar Desa', zoneId: 'z-a', lat: -8.4, lng: 115.18 };

async function failure(promise: Promise<unknown>): Promise<HttpException> {
  const error: unknown = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(HttpException);
  return error as HttpException;
}

describe('RouteDistanceService.distanceBetween', () => {
  let gateway: string | null;
  let matrix: (number | null)[][];
  let matrixCalls: LatLng[][];
  const routing = {
    gatewayUrl: (): string | null => gateway,
    distanceMatrix: (points: LatLng[]): Promise<(number | null)[][]> => {
      matrixCalls.push(points);
      return Promise.resolve(matrix);
    },
  } as unknown as RoutingService;
  const landmarks = {
    findLandmark: (id: string) => Promise.resolve({ ...LANDMARK, id }),
  } as unknown as DistancesService;
  const service = new RouteDistanceService(routing, landmarks);

  beforeEach(() => {
    gateway = 'https://maps.example';
    matrix = [
      [0, 1108],
      [1108, 0],
    ];
    matrixCalls = [];
  });

  it('dua titik bebas: matriks dua titik [from, to] dan hasilnya matrix[0][1]', async () => {
    matrix = [
      [0, 1108],
      [1200, 0],
    ];

    await expect(service.distanceBetween(A, B)).resolves.toBe(1108);

    expect(matrixCalls).toEqual([[A, B]]);
  });

  it('titik bebas dan patokan: koordinat patokan diambil dari data patokan', async () => {
    await service.distanceBetween(A, { landmarkId: 'l-pasar' });

    expect(matrixCalls).toEqual([[A, { lat: LANDMARK.lat, lng: LANDMARK.lng }]]);
  });

  it('dua patokan ditolak (400) karena memakai jarak antar patokan, tanpa memanggil matriks', async () => {
    const error = await failure(
      service.distanceBetween({ landmarkId: 'l-a' }, { landmarkId: 'l-b' }),
    );

    expect(error.getStatus()).toBe(400);
    expect(error.getResponse()).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(matrixCalls).toHaveLength(0);
  });

  it('pasangan tidak terhubung lewat jalan (null): ROUTE_UNREACHABLE (422)', async () => {
    matrix = [
      [0, null],
      [null, 0],
    ];

    const error = await failure(service.distanceBetween(A, B));

    expect(error.getStatus()).toBe(422);
    expect(error.getResponse()).toMatchObject({ code: ERROR_CODES.ROUTE_UNREACHABLE });
  });

  it('provider bukan maps: AUTO_DISTANCE_UNAVAILABLE (422), tanpa memanggil matriks', async () => {
    gateway = null;

    const error = await failure(service.distanceBetween(A, B));

    expect(error.getStatus()).toBe(422);
    expect(error.getResponse()).toMatchObject({ code: ERROR_CODES.AUTO_DISTANCE_UNAVAILABLE });
    expect(matrixCalls).toHaveLength(0);
  });
});
