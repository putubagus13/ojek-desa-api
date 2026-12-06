import { outOfZoneAllowed } from './dispatch.eligibility';

describe('outOfZoneAllowed', () => {
  it('order dalam zona selalu boleh', () => {
    expect(outOfZoneAllowed({ isOutOfZone: false, readyCount: 1, minReady: 2 })).toBe(true);
  });

  it.each([
    [4, 2, true],
    [3, 2, true],
    [2, 2, false],
    [1, 2, false],
    [0, 2, false],
    [1, 0, true],
  ])('luar zona: %i driver READY, minimal sisa %i → %s', (readyCount, minReady, expected) => {
    expect(outOfZoneAllowed({ isOutOfZone: true, readyCount, minReady })).toBe(expected);
  });
});
