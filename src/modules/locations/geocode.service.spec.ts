import { Logger } from '@nestjs/common';
import { RoutingService } from '../routing/routing.service';
import { GeocodeService } from './geocode.service';

const POINT = { lat: -5.230958, lng: 105.820786 };
const FEATURES = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        name: 'Jalan Raya Karang Anyar',
        city: 'Karang Anyar',
        county: 'Lampung Timur',
      },
    },
  ],
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });

describe('GeocodeService.reverse', () => {
  let gateway: string | null;
  let fetchMock: jest.SpiedFunction<typeof fetch>;
  let warn: jest.SpiedFunction<typeof Logger.prototype.warn>;
  const service = new GeocodeService({ gatewayUrl: () => gateway } as unknown as RoutingService);

  beforeEach(() => {
    gateway = 'https://maps.example';
    fetchMock = jest.spyOn(globalThis, 'fetch');
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('memanggil /v1/geocode/reverse dengan parameter lon (bukan lng), lang=id, dan limit=1', async () => {
    fetchMock.mockResolvedValue(json(FEATURES));

    await service.reverse(POINT);

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://maps.example/v1/geocode/reverse?lat=-5.230958&lon=105.820786&lang=id&limit=1',
    );
  });

  it('mengembalikan teks dari fitur pertama', async () => {
    fetchMock.mockResolvedValue(json(FEATURES));

    await expect(service.reverse(POINT)).resolves.toBe(
      'Jalan Raya Karang Anyar, Karang Anyar, Lampung Timur',
    );
  });

  it('mengembalikan null tanpa menghubungi jaringan bila provider bukan maps', async () => {
    gateway = null;

    await expect(service.reverse(POINT)).resolves.toBeNull();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['HTTP 500', () => Promise.resolve(json({}, 500))],
    ['JSON rusak', () => Promise.resolve(new Response('bukan json', { status: 200 }))],
    ['bentuk respons tak dikenal', () => Promise.resolve(json({ hasil: [] }))],
    ['tanpa fitur', () => Promise.resolve(json({ features: [] }))],
    ['fetch melempar', () => Promise.reject(new Error('fetch failed'))],
  ])('mengembalikan null (tanpa melempar) untuk %s', async (_name, respond) => {
    fetchMock.mockImplementation(respond);

    await expect(service.reverse(POINT)).resolves.toBeNull();
  });

  it('tidak menulis koordinat atau URL ke log saat gagal', async () => {
    const leaky = new Error(
      'connect ECONNREFUSED https://maps.example/v1/geocode/reverse?lat=-5.230958&lon=105.820786',
    );
    fetchMock.mockRejectedValueOnce(leaky).mockResolvedValueOnce(json({}, 500));

    await service.reverse(POINT);
    await service.reverse(POINT);

    expect(warn).toHaveBeenCalledTimes(2);
    for (const [message] of warn.mock.calls) {
      expect(String(message)).not.toMatch(/-5\.23|105\.82|maps\.example/);
    }
  });
});
