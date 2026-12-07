import { DailyOrderRow, buildDailyReport } from './daily-report.rules';

const ZONE_A = { id: 'za', code: 'A', name: 'Zona A' };
const ZONE_B = { id: 'zb', code: 'B', name: 'Zona B' };
/** WIB = UTC+7. */
const wib = (clock: string): Date => {
  const [h = 0, m = 0] = clock.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, 7, h - 7, m));
};
const row = (over: Partial<DailyOrderRow> = {}): DailyOrderRow => ({
  status: 'COMPLETED',
  service: 'OJEK',
  createdAt: wib('09:10'),
  fare: 10_000,
  zone: ZONE_A,
  ...over,
});

describe('buildDailyReport', () => {
  it('hari kosong: semua kategori ada bernilai nol, 24 jam, tanpa zona', () => {
    const report = buildDailyReport('2026-12-07', 'Asia/Jakarta', []);

    expect(report.totals).toEqual({
      orders: 0,
      completed: 0,
      cancelled: 0,
      inProgress: 0,
      completedFare: 0,
    });
    expect(Object.keys(report.byStatus)).toHaveLength(8);
    expect(Object.keys(report.byService).sort()).toEqual([
      'ANTAR',
      'MAKAN',
      'OJEK',
      'SEKOLAH',
      'TITIP',
    ]);
    expect(report.byHour).toHaveLength(24);
    expect(report.byHour.every((h) => h.orders === 0)).toBe(true);
    expect(report.byZone).toEqual([]);
  });

  it('menghitung per status dan total; tarif hanya dari order selesai', () => {
    const report = buildDailyReport('2026-12-07', 'Asia/Jakarta', [
      row({ fare: 12_500 }),
      row({ fare: 7_500 }),
      row({ status: 'CANCELLED', fare: 99_000 }),
      row({ status: 'ON_TRIP', fare: 50_000 }),
      row({ status: 'NEW', fare: 1_000 }),
    ]);

    expect(report.totals).toEqual({
      orders: 5,
      completed: 2,
      cancelled: 1,
      inProgress: 2,
      completedFare: 20_000,
    });
    expect(report.byStatus).toMatchObject({
      COMPLETED: 2,
      CANCELLED: 1,
      ON_TRIP: 1,
      NEW: 1,
      ASSIGNED: 0,
    });
  });

  it('menghitung per layanan', () => {
    const report = buildDailyReport('2026-12-07', 'Asia/Jakarta', [
      row({ service: 'OJEK' }),
      row({ service: 'TITIP' }),
      row({ service: 'TITIP' }),
    ]);

    expect(report.byService).toEqual({ OJEK: 1, ANTAR: 0, TITIP: 2, MAKAN: 0, SEKOLAH: 0 });
  });

  it('jam menurut zona waktu aplikasi, bukan UTC: 23:30 WIB (16:30 UTC) masuk jam 23', () => {
    const report = buildDailyReport('2026-12-07', 'Asia/Jakarta', [
      row({ createdAt: wib('00:05') }),
      row({ createdAt: wib('09:59') }),
      row({ createdAt: wib('10:00') }),
      row({ createdAt: wib('23:30') }),
    ]);

    const at = (hour: number): number => report.byHour[hour]?.orders ?? -1;
    expect([at(0), at(9), at(10), at(23)]).toEqual([1, 1, 1, 1]);
    expect(report.byHour.reduce((sum, h) => sum + h.orders, 0)).toBe(4);
  });

  it('zona diurutkan dari order terbanyak, lalu kode', () => {
    const report = buildDailyReport('2026-12-07', 'Asia/Jakarta', [
      row({ zone: ZONE_B }),
      row({ zone: ZONE_A }),
      row({ zone: ZONE_B }),
    ]);

    expect(report.byZone).toEqual([
      { zoneId: 'zb', code: 'B', name: 'Zona B', orders: 2 },
      { zoneId: 'za', code: 'A', name: 'Zona A', orders: 1 },
    ]);
  });

  it('mengembalikan tanggal dan zona waktu yang diminta', () => {
    const report = buildDailyReport('2026-12-07', 'Asia/Makassar', []);

    expect(report).toMatchObject({ date: '2026-12-07', timeZone: 'Asia/Makassar' });
  });
});
