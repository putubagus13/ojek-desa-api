import { BadGatewayException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { Env } from '../../config/env.schema';
import { RoutingService } from './routing.service';

const POINTS = [
  { lat: -8.4095, lng: 115.1889 },
  { lat: -8.41, lng: 115.19 },
];

function makeService(overrides: Record<string, string> = {}): RoutingService {
  const values: Record<string, string> = {
    ROUTING_PROVIDER: 'maps',
    ROUTING_BASE_URL: 'https://maps.example',
    NODE_ENV: 'test',
    ...overrides,
  };
  const config = { get: (key: string) => values[key] } as unknown as ConfigService<Env, true>;
  return new RoutingService(config);
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });

describe('RoutingService.distanceMatrix', () => {
  let fetchMock: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /** URL yang dipanggil `fetch`; service selalu mengirim string, jadi selain itu dianggap kosong. */
  const calledUrl = (): string => {
    const input = fetchMock.mock.calls[0]?.[0];
    return typeof input === 'string' ? input : '';
  };

  const expectRoutingUnavailable = async (promise: Promise<unknown>): Promise<void> => {
    const error: unknown = await promise.catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BadGatewayException);
    expect((error as BadGatewayException).getResponse()).toMatchObject({
      code: ERROR_CODES.ROUTING_UNAVAILABLE,
    });
  };

  it('provider maps: memanggil /v1/matrix mode moto dan mengembalikan meter bulat', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        ok: true,
        meters: [
          [0, 1234.4],
          [null, 0],
        ],
      }),
    );

    const matrix = await makeService().distanceMatrix(POINTS);

    expect(calledUrl()).toBe(
      'https://maps.example/v1/matrix/moto/-8.409500,115.188900;-8.410000,115.190000',
    );
    expect(matrix).toEqual([
      [0, 1234],
      [null, 0],
    ]);
  });

  it('provider osrm: tetap memanggil Table API OSRM', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        code: 'Ok',
        distances: [
          [0, 10],
          [20, 0],
        ],
      }),
    );

    const matrix = await makeService({
      ROUTING_PROVIDER: 'osrm',
      ROUTING_BASE_URL: 'http://osrm:5000',
    }).distanceMatrix(POINTS);

    expect(calledUrl()).toBe(
      'http://osrm:5000/table/v1/driving/115.188900,-8.409500;115.190000,-8.410000?annotations=distance',
    );
    expect(matrix).toEqual([
      [0, 10],
      [20, 0],
    ]);
  });

  it('provider maps: HTTP 200 dengan ok:false dianggap gagal (ROUTING_UNAVAILABLE)', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: false, reason: 'no_route' }));

    await expectRoutingUnavailable(makeService().distanceMatrix(POINTS));
  });

  it('status bukan 2xx dianggap gagal (ROUTING_UNAVAILABLE)', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: false }, 429));

    await expectRoutingUnavailable(makeService().distanceMatrix(POINTS));
  });

  it('kegagalan jaringan dianggap gagal (ROUTING_UNAVAILABLE)', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    await expectRoutingUnavailable(makeService().distanceMatrix(POINTS));
  });

  it('alasan teknis hanya masuk log, tidak ke pesan untuk klien', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: false, reason: 'no_route' }));
    const logged = jest.spyOn(Logger.prototype, 'error');

    const error: unknown = await makeService()
      .distanceMatrix(POINTS)
      .catch((caught: unknown) => caught);

    expect(String(logged.mock.calls[0]?.[0])).toContain('no_route');
    expect(JSON.stringify((error as BadGatewayException).getResponse())).not.toContain('no_route');
  });
});

describe('RoutingService.onModuleInit', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('memperingatkan di production bila provider maps masih memakai host demo OSRM', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    makeService({
      NODE_ENV: 'production',
      ROUTING_BASE_URL: 'https://router.project-osrm.org',
    }).onModuleInit();

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ROUTING_PROVIDER=maps'));
  });

  it('memperingatkan di production bila provider osrm memakai server demo publik', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    makeService({
      NODE_ENV: 'production',
      ROUTING_PROVIDER: 'osrm',
      ROUTING_BASE_URL: 'https://router.project-osrm.org',
    }).onModuleInit();

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('server demo publik'));
  });

  it('tidak memperingatkan bila alamat milik sendiri', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    makeService({ NODE_ENV: 'production' }).onModuleInit();

    expect(warn).not.toHaveBeenCalled();
  });
});

describe('RoutingService.gatewayUrl', () => {
  it('mengembalikan alamat dasar gateway tanpa garis miring akhir bila provider maps', () => {
    expect(makeService({ ROUTING_BASE_URL: 'https://maps.example/' }).gatewayUrl()).toBe(
      'https://maps.example',
    );
  });

  it('mengembalikan null bila provider bukan maps (OSRM tidak punya geocode dan hanya profil mobil)', () => {
    expect(makeService({ ROUTING_PROVIDER: 'osrm' }).gatewayUrl()).toBeNull();
  });
});
