import { DriverInfo, DriverOrderRow, buildDriverReport } from './driver-report.rules';

const made: DriverInfo = { id: 'd1', name: 'Made', plate: 'DK 1 A' };
const wayan: DriverInfo = { id: 'd2', name: 'Wayan', plate: 'DK 2 B' };
const order = (driverId: string, over: Partial<DriverOrderRow> = {}): DriverOrderRow => ({
  driverId,
  status: 'COMPLETED',
  rating: null,
  ...over,
});
const build = (
  over: Partial<Parameters<typeof buildDriverReport>[0]> = {},
): ReturnType<typeof buildDriverReport> =>
  buildDriverReport({
    drivers: [made, wayan],
    orders: [],
    cancelledByDriver: [],
    interests: [],
    ...over,
  });

describe('buildDriverReport', () => {
  it('driver tanpa aktivitas tidak muncul', () => {
    expect(build()).toEqual([]);
    expect(build({ orders: [order('d1')] }).map((r) => r.driverId)).toEqual(['d1']);
  });

  it('menghitung order, selesai, dan batal oleh driver', () => {
    const [row] = build({
      orders: [
        order('d1'),
        order('d1'),
        order('d1', { status: 'CANCELLED' }),
        order('d1', { status: 'ON_TRIP' }),
      ],
      cancelledByDriver: [{ driverId: 'd1' }, { driverId: 'd1' }],
    });

    expect(row).toMatchObject({ orders: 4, completed: 2, cancelledByDriver: 2 });
  });

  it('rata-rata rating hanya dari order yang dinilai, dibulatkan 2 desimal; tanpa rating → null', () => {
    const [rated] = build({
      orders: [
        order('d1', { rating: 5 }),
        order('d1', { rating: 4 }),
        order('d1', { rating: 4 }),
        order('d1'),
      ],
    });
    const [unrated] = build({ orders: [order('d1')] });

    expect(rated).toMatchObject({ ratingAverage: 4.33, ratingCount: 3 });
    expect(unrated).toMatchObject({ ratingAverage: null, ratingCount: 0 });
  });

  it('lama respons: rata-rata detik dibulatkan; nilai negatif dianggap nol; tanpa minat → null', () => {
    const [fast] = build({
      interests: [
        { driverId: 'd1', responseSec: 3 },
        { driverId: 'd1', responseSec: 8 },
        { driverId: 'd1', responseSec: -5 },
      ],
    });
    const [none] = build({ orders: [order('d1')] });

    expect(fast).toMatchObject({ interests: 3, avgResponseSec: 4 });
    expect(none).toMatchObject({ interests: 0, avgResponseSec: null });
  });

  it('driver yang hanya menekan AMBIL (belum menang) tetap muncul', () => {
    const rows = build({ interests: [{ driverId: 'd2', responseSec: 10 }] });

    expect(rows).toMatchObject([{ driverId: 'd2', orders: 0, completed: 0, interests: 1 }]);
  });

  it('urut dari paling banyak selesai, lalu nama', () => {
    const rows = build({
      orders: [order('d2'), order('d2'), order('d1')],
    });
    expect(rows.map((r) => r.name)).toEqual(['Wayan', 'Made']);

    const tie = build({ orders: [order('d2'), order('d1')] });
    expect(tie.map((r) => r.name)).toEqual(['Made', 'Wayan']);
  });

  it('data driver yang tidak dikenal diabaikan (tidak ada di daftar driver)', () => {
    expect(build({ orders: [order('hantu')] })).toEqual([]);
  });
});
