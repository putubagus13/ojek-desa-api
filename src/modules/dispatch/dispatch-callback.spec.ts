import { buildDispatchCallback, parseDispatchCallback } from './dispatch-callback';

const ID = 'clx0abc123def456ghi789jk';

describe('parseDispatchCallback', () => {
  it.each([
    [`amb:${ID}`, { type: 'TAKE', roundId: ID }],
    [`st:${ID}:otw`, { type: 'STATUS', orderId: ID, step: 'otw' }],
    [`st:${ID}:pick`, { type: 'STATUS', orderId: ID, step: 'pick' }],
    [`st:${ID}:done`, { type: 'STATUS', orderId: ID, step: 'done' }],
    [`cxl:${ID}:bike`, { type: 'CANCEL', orderId: ID, reason: 'bike' }],
    [`cxl:${ID}:ill`, { type: 'CANCEL', orderId: ID, reason: 'ill' }],
    ['stay:A', { type: 'STAY', zoneCode: 'A' }],
  ])('%s dikenali', (data, expected) => {
    expect(parseDispatchCallback(data)).toEqual(expected);
  });

  it.each([
    '',
    'amb',
    'amb:',
    'amb:pendek',
    `amb:${ID.toUpperCase()}`,
    `amb:${ID}:x`,
    `st:${ID}`,
    `st:${ID}:selesai`,
    `st:${ID}:otw:x`,
    `cxl:${ID}:rusak`,
    `cxl:${ID}`,
    'stay:',
    'stay:a',
    'stay:A:B',
    `amb:${ID}\n`,
    `amb:${'a'.repeat(40)}`,
    `xyz:${ID}`,
  ])('menolak bentuk aneh: %j', (data) => {
    expect(parseDispatchCallback(data)).toBeNull();
  });
});

describe('buildDispatchCallback', () => {
  it.each([
    { type: 'TAKE', roundId: ID },
    { type: 'STATUS', orderId: ID, step: 'done' },
    { type: 'CANCEL', orderId: ID, reason: 'other' },
    { type: 'STAY', zoneCode: 'ZONA1' },
  ] as const)('hasilnya bisa diurai kembali dan muat 64 byte: %j', (callback) => {
    const data = buildDispatchCallback(callback);

    expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
    expect(parseDispatchCallback(data)).toEqual(callback);
  });

  it('menolak data yang melebihi batas', () => {
    expect(() => buildDispatchCallback({ type: 'TAKE', roundId: 'x'.repeat(80) })).toThrow(
      RangeError,
    );
  });
});
