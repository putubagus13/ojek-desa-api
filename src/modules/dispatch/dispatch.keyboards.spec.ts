import { googleMapsUrl, mapButtons, orderKeyboard } from './dispatch.keyboards';
import { toInlineKeyboard } from './dispatch-notifier.service';
import { parseDispatchCallback } from './dispatch-callback';

const ID = 'clx0abc123def456ghi789jk';
const parsed = (
  status: Parameters<typeof orderKeyboard>[1],
): ReturnType<typeof parseDispatchCallback>[] =>
  orderKeyboard(ID, status)
    .flat()
    .map((b) => parseDispatchCallback(b.callback));

describe('orderKeyboard', () => {
  it('ASSIGNED: OTW dan tiga alasan batal', () => {
    expect(parsed('ASSIGNED')).toEqual([
      { type: 'STATUS', orderId: ID, step: 'otw' },
      { type: 'CANCEL', orderId: ID, reason: 'bike' },
      { type: 'CANCEL', orderId: ID, reason: 'ill' },
      { type: 'CANCEL', orderId: ID, reason: 'other' },
    ]);
  });

  it('HEADING_PICKUP: JEMPUT dan tombol batal', () => {
    expect(parsed('HEADING_PICKUP')[0]).toEqual({ type: 'STATUS', orderId: ID, step: 'pick' });
    expect(parsed('HEADING_PICKUP')).toHaveLength(4);
  });

  it('ON_TRIP: hanya SELESAI, tanpa tombol batal (batal hanya sebelum ON_TRIP)', () => {
    expect(parsed('ON_TRIP')).toEqual([{ type: 'STATUS', orderId: ID, step: 'done' }]);
  });

  it.each(['NEW', 'CONFIRMED', 'WAITING_DRIVER', 'COMPLETED', 'CANCELLED'] as const)(
    '%s tidak punya tombol',
    (status) => {
      expect(orderKeyboard(ID, status)).toEqual([]);
    },
  );

  it('semua tombol punya callback yang valid dan muat 64 byte', () => {
    for (const status of ['ASSIGNED', 'HEADING_PICKUP', 'ON_TRIP'] as const) {
      for (const { callback } of orderKeyboard(ID, status).flat()) {
        expect(Buffer.byteLength(callback)).toBeLessThanOrEqual(64);
        expect(parseDispatchCallback(callback)).not.toBeNull();
      }
    }
  });
});

const PICKUP = { lat: -5.230958, lng: 105.820786 };
const DROP = { lat: -5.241, lng: 105.83 };
const PICKUP_URL = 'https://www.google.com/maps/search/?api=1&query=-5.230958,105.820786';
const DROP_URL = 'https://www.google.com/maps/search/?api=1&query=-5.241000,105.830000';

describe('googleMapsUrl', () => {
  it('enam desimal, lat lalu lng', () => {
    expect(googleMapsUrl(PICKUP)).toBe(PICKUP_URL);
  });

  it('koordinat sangat kecil tidak memakai notasi ilmiah', () => {
    const query = googleMapsUrl({ lat: 0.0000001, lng: 0.0000002 }).split('query=')[1];

    expect(query).toMatch(/^-?\d+\.\d{6},-?\d+\.\d{6}$/);
  });
});

describe('mapButtons', () => {
  it.each(['ASSIGNED', 'HEADING_PICKUP', 'ON_TRIP'] as const)(
    '%s dengan dua titik: satu baris berisi tombol jemput dan tujuan',
    (status) => {
      expect(mapButtons(status, { pickup: PICKUP, drop: DROP })).toEqual([
        [
          { text: '📍 Buka titik jemput', url: PICKUP_URL },
          { text: '📍 Buka titik tujuan', url: DROP_URL },
        ],
      ]);
    },
  );

  it('hanya titik jemput: satu tombol jemput', () => {
    expect(mapButtons('ASSIGNED', { pickup: PICKUP, drop: null })).toEqual([
      [{ text: '📍 Buka titik jemput', url: PICKUP_URL }],
    ]);
  });

  it('hanya titik tujuan: satu tombol tujuan', () => {
    expect(mapButtons('ON_TRIP', { pickup: null, drop: DROP })).toEqual([
      [{ text: '📍 Buka titik tujuan', url: DROP_URL }],
    ]);
  });

  it('tanpa titik: tidak ada baris', () => {
    expect(mapButtons('ASSIGNED', { pickup: null, drop: null })).toEqual([]);
  });

  it.each(['NEW', 'CONFIRMED', 'WAITING_DRIVER', 'COMPLETED', 'CANCELLED'] as const)(
    '%s: tidak ada tombol peta walau ada titik',
    (status) => {
      expect(mapButtons(status, { pickup: PICKUP, drop: DROP })).toEqual([]);
    },
  );
});

describe('toInlineKeyboard', () => {
  it('tombol url menjadi { text, url }, tombol callback menjadi { text, callback_data }', () => {
    const keyboard = toInlineKeyboard([
      ...mapButtons('ASSIGNED', { pickup: PICKUP, drop: null }),
      ...orderKeyboard(ID, 'ON_TRIP'),
    ]);

    expect(keyboard.inline_keyboard).toEqual([
      [{ text: '📍 Buka titik jemput', url: PICKUP_URL }],
      [{ text: '✅ SELESAI', callback_data: `st:${ID}:done` }],
    ]);
  });
});
