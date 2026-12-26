import { hasPairedCoordinates } from './order-route.rules';

describe('hasPairedCoordinates', () => {
  it('lat dan lng sama-sama ada → true', () => {
    expect(hasPairedCoordinates({ lat: -5.23, lng: 105.82 })).toBe(true);
  });

  it('keduanya kosong (titik bebas tanpa pin) → true', () => {
    expect(hasPairedCoordinates({})).toBe(true);
  });

  it('nol tetap dianggap ada (bukan kosong)', () => {
    expect(hasPairedCoordinates({ lat: 0, lng: 105.82 })).toBe(true);
  });

  it.each([
    ['hanya lat', { lat: -5.23 }],
    ['hanya lng', { lng: 105.82 }],
  ])('%s → false', (_label, point) => {
    expect(hasPairedCoordinates(point)).toBe(false);
  });
});
