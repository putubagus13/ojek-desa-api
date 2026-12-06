import { MAX_SCHEDULE_DAYS, checkSchedule } from './order-schedule.rules';

const NOW = new Date('2026-12-07T03:00:00Z');
const hoursFromNow = (hours: number): Date => new Date(NOW.getTime() + hours * 3_600_000);

describe('checkSchedule', () => {
  it('waktu di masa depan yang wajar diterima', () => {
    expect(checkSchedule(hoursFromNow(2), NOW)).toBeNull();
    expect(checkSchedule(hoursFromNow(24 * (MAX_SCHEDULE_DAYS - 1)), NOW)).toBeNull();
  });

  it('waktu yang sudah lewat atau sama dengan sekarang ditolak', () => {
    expect(checkSchedule(hoursFromNow(-1), NOW)).toBe('PAST');
    expect(checkSchedule(NOW, NOW)).toBe('PAST');
  });

  it('terlalu jauh ke depan ditolak', () => {
    expect(checkSchedule(hoursFromNow(24 * MAX_SCHEDULE_DAYS + 1), NOW)).toBe('TOO_FAR');
  });

  it('tepat di batas hari maksimum masih diterima', () => {
    expect(checkSchedule(hoursFromNow(24 * MAX_SCHEDULE_DAYS), NOW)).toBeNull();
  });

  it('tanggal tidak valid ditolak sebagai lampau', () => {
    expect(checkSchedule(new Date('bukan tanggal'), NOW)).toBe('PAST');
  });
});
