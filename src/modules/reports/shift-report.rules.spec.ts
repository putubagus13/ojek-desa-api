import { ConfirmRow, ShiftOrderRow, ShiftRow, buildShiftReport } from './shift-report.rules';

const at = (clock: string): Date => new Date(`2026-12-07T${clock}:00Z`);
const NOW = at('12:00');
const shift = (over: Partial<ShiftRow> = {}): ShiftRow => ({
  id: 's1',
  user: { id: 'u1', name: 'Ayu' },
  startedAt: at('01:00'),
  endedAt: at('09:00'),
  lateMinutes: 0,
  ...over,
});
const order = (id: string, clock: string, over: Partial<ShiftOrderRow> = {}): ShiftOrderRow => ({
  id,
  createdById: 'u1',
  createdAt: at(clock),
  prepayRequired: false,
  ...over,
});
const confirm = (orderId: string, clock: string): ConfirmRow => ({ orderId, at: at(clock) });
const build = (
  over: Partial<Parameters<typeof buildShiftReport>[0]> = {},
): ReturnType<typeof buildShiftReport> =>
  buildShiftReport({
    shifts: [shift()],
    orders: [],
    confirms: [],
    slowConfirmMin: 5,
    now: NOW,
    ...over,
  });

describe('buildShiftReport', () => {
  it('shift tanpa order: nol dan rata-rata null', () => {
    expect(build()[0]).toMatchObject({
      ordersCreated: 0,
      confirmedOrders: 0,
      avgConfirmSec: null,
      slowConfirmations: 0,
    });
  });

  it('hanya order buatan pemilik shift di dalam jendela shift (kedua ujung termasuk)', () => {
    const [row] = build({
      orders: [
        order('in1', '01:00'),
        order('in2', '09:00'),
        order('before', '00:59'),
        order('after', '09:01'),
        order('other', '03:00', { createdById: 'u2' }),
      ],
    });

    expect(row?.ordersCreated).toBe(2);
  });

  it('shift yang masih berjalan dihitung sampai sekarang', () => {
    const [row] = build({
      shifts: [shift({ endedAt: null })],
      orders: [order('a', '11:59'), order('b', '12:01')],
    });

    expect(row?.ordersCreated).toBe(1);
  });

  it('rata-rata waktu respons dibulatkan; yang lewat batas dihitung lambat (batas tepat 5 menit belum lambat)', () => {
    const [row] = build({
      orders: [order('a', '02:00'), order('b', '03:00'), order('c', '04:00')],
      confirms: [confirm('a', '02:01'), confirm('b', '03:05'), confirm('c', '04:06')],
    });

    expect(row).toMatchObject({ confirmedOrders: 3, avgConfirmSec: 240, slowConfirmations: 1 });
  });

  it('order belum dikonfirmasi tidak ikut rata-rata', () => {
    const [row] = build({
      orders: [order('a', '02:00'), order('b', '03:00')],
      confirms: [confirm('a', '02:02')],
    });

    expect(row).toMatchObject({ ordersCreated: 2, confirmedOrders: 1, avgConfirmSec: 120 });
  });

  it('order wajib transfer tidak dihitung waktu responsnya', () => {
    const [row] = build({
      orders: [order('a', '02:00', { prepayRequired: true })],
      confirms: [confirm('a', '05:00')],
    });

    expect(row).toMatchObject({
      ordersCreated: 1,
      confirmedOrders: 0,
      avgConfirmSec: null,
      slowConfirmations: 0,
    });
  });

  it('batas lambat dari pengaturan dihormati', () => {
    const input = { orders: [order('a', '02:00')], confirms: [confirm('a', '02:03')] };

    expect(build({ ...input, slowConfirmMin: 2 })[0]?.slowConfirmations).toBe(1);
    expect(build({ ...input, slowConfirmMin: 3 })[0]?.slowConfirmations).toBe(0);
  });

  it('menyalin keterlambatan masuk shift dan data pemilik', () => {
    const [row] = build({ shifts: [shift({ lateMinutes: 12 })] });

    expect(row).toMatchObject({ shiftId: 's1', lateMinutes: 12, user: { id: 'u1', name: 'Ayu' } });
  });
});
