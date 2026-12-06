import {
  DriverCallback,
  MAX_CALLBACK_BYTES,
  buildCallback,
  parseCallback,
} from './driver-callback';

describe('parseCallback', () => {
  it.each([
    ['on:A', { type: 'ON', zoneCode: 'A' }],
    ['on:BARAT2', { type: 'ON', zoneCode: 'BARAT2' }],
    ['zn:B', { type: 'MOVE', zoneCode: 'B' }],
    ['off', { type: 'OFF' }],
    ['brk', { type: 'BREAK' }],
  ])('%s dikenali', (data, expected) => {
    expect(parseCallback(data)).toEqual(expected);
  });

  it.each([
    '',
    'on',
    'on:',
    'on:a',
    'on:A:B',
    'on:A B',
    'on:../etc',
    'on:ABCDEFGHIJKLMNOPQ',
    'zn',
    'off:A',
    'brk:1',
    'amb:123',
    'OFF',
    'on:A\n',
  ])('menolak data yang tidak dikenal atau berbentuk aneh: %j', (data) => {
    expect(parseCallback(data)).toBeNull();
  });
});

describe('buildCallback', () => {
  it.each<DriverCallback>([
    { type: 'ON', zoneCode: 'A' },
    { type: 'MOVE', zoneCode: 'ZONA9' },
    { type: 'OFF' },
    { type: 'BREAK' },
  ])('hasilnya bisa diurai kembali dan muat 64 byte: %j', (callback) => {
    const data = buildCallback(callback);

    expect(Buffer.byteLength(data)).toBeLessThanOrEqual(MAX_CALLBACK_BYTES);
    expect(parseCallback(data)).toEqual(callback);
  });

  it('menolak data yang melebihi batas Telegram', () => {
    expect(() => buildCallback({ type: 'ON', zoneCode: 'A'.repeat(70) })).toThrow(RangeError);
  });
});
