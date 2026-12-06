import { normalizePlate } from './driver-fields';

describe('normalizePlate', () => {
  it.each([
    ['DK 1234 AB', 'DK 1234 AB'],
    ['dk1234ab', 'DK 1234 AB'],
    ['  dk   1234   ab ', 'DK 1234 AB'],
    ['B 1 A', 'B 1 A'],
    ['BE 9999', 'BE 9999'],
    ['L5678XYZ', 'L 5678 XYZ'],
  ])('%j → %j', (input, expected) => {
    expect(normalizePlate(input)).toBe(expected);
  });

  it.each([
    '',
    '1234',
    'DK',
    'DKX 1234 AB',
    'DK 12345 AB',
    'DK 1234 ABCD',
    'DK-1234-AB',
    'DK 12 34',
  ])('menolak %j', (input) => {
    expect(normalizePlate(input)).toBeNull();
  });
});
