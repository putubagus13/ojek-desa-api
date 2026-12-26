import { isValidCoordinate } from './coordinates';

describe('isValidCoordinate', () => {
  it('menerima titik di Indonesia', () => {
    expect(isValidCoordinate({ lat: -5.23, lng: 105.82 })).toBe(true);
  });

  it.each([
    ['titik 0,0 (dikirim WhatsApp saat lokasi gagal didapat)', { lat: 0, lng: 0 }],
    ['lintang di atas 90', { lat: 91, lng: 10 }],
    ['lintang di bawah -90', { lat: -91, lng: 10 }],
    ['bujur di atas 180', { lat: 10, lng: 181 }],
    ['bujur di bawah -180', { lat: 10, lng: -181 }],
    ['lintang bukan angka', { lat: Number.NaN, lng: 1 }],
    ['bujur tak terhingga', { lat: 1, lng: Number.POSITIVE_INFINITY }],
  ])('menolak %s', (_name, point) => {
    expect(isValidCoordinate(point)).toBe(false);
  });

  it('menerima titik di tepi rentang yang sah', () => {
    expect(isValidCoordinate({ lat: 90, lng: 180 })).toBe(true);
    expect(isValidCoordinate({ lat: -90, lng: -180 })).toBe(true);
  });
});
