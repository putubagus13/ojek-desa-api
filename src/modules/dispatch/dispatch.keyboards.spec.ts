import { orderKeyboard } from './dispatch.keyboards';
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
