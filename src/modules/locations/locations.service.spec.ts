import { HttpException } from '@nestjs/common';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { LatLng } from '../../common/utils/coordinates';
import { GeocodeService } from './geocode.service';
import { LocationsService } from './locations.service';

const FULL = 'https://maps.google.com/?q=-5.230958,105.820786&entry=gps';
const SHORT = 'https://maps.app.goo.gl/AbC123';
const POINT = { lat: -5.230958, lng: 105.820786 };

const redirect = (to: string): Response =>
  new Response(null, { status: 302, headers: { location: to } });

async function failure(promise: Promise<unknown>): Promise<HttpException> {
  const error: unknown = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(HttpException);
  return error as HttpException;
}

describe('LocationsService.resolveMapLink', () => {
  let text: string | null;
  let reversed: LatLng[];
  let fetchMock: jest.SpiedFunction<typeof fetch>;
  const geocode = {
    reverse: (point: LatLng): Promise<string | null> => {
      reversed.push(point);
      return Promise.resolve(text);
    },
  } as unknown as GeocodeService;
  const service = new LocationsService(geocode);

  beforeEach(() => {
    text = 'Jalan Raya Karang Anyar, Karang Anyar, Lampung Timur';
    reversed = [];
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('link penuh: koordinat dari link dan teks dari reverse geocode, tanpa jaringan untuk link', async () => {
    await expect(service.resolveMapLink(FULL)).resolves.toEqual({ ...POINT, text });

    expect(reversed).toEqual([POINT]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('link pendek: diikuti ke link penuh lalu diperlakukan sama', async () => {
    fetchMock.mockResolvedValue(redirect(FULL));

    await expect(service.resolveMapLink(SHORT)).resolves.toEqual({ ...POINT, text });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('geocode tidak menemukan alamat: text null, koordinat tetap', async () => {
    text = null;

    await expect(service.resolveMapLink(FULL)).resolves.toEqual({ ...POINT, text: null });
  });

  it.each([
    [
      'link pendek tidak bisa diselesaikan',
      SHORT,
      () => fetchMock.mockRejectedValue(new Error('x')),
    ],
    [
      'link pendek berujung ke halaman tanpa koordinat',
      SHORT,
      () => fetchMock.mockResolvedValue(redirect('https://consent.google.com/ml')),
    ],
    ['bukan link peta', 'https://example.com/?q=-5.2,105.8', () => undefined],
    ['titik 0,0', 'https://maps.google.com/?q=0,0', () => undefined],
  ])('MAP_LINK_INVALID (400) untuk %s, tanpa memanggil geocode', async (_name, url, arrange) => {
    arrange();

    const error = await failure(service.resolveMapLink(url));

    expect(error.getStatus()).toBe(400);
    expect(error.getResponse()).toMatchObject({ code: ERROR_CODES.MAP_LINK_INVALID });
    expect(reversed).toHaveLength(0);
  });
});
