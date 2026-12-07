import { MAX_SCHEDULE_DAYS, checkSchedule, isScheduledDispatchDue } from './order-schedule.rules';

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

describe('isScheduledDispatchDue', () => {
  const pickupAt = hoursFromNow(3);

  it('belum waktunya sebelum jendela pembukaan (60 menit sebelum jemput)', () => {
    expect(isScheduledDispatchDue(pickupAt, hoursFromNow(1.9), 60)).toBe(false);
  });

  it('tepat 60 menit sebelum jemput sudah waktunya', () => {
    expect(isScheduledDispatchDue(pickupAt, hoursFromNow(2), 60)).toBe(true);
  });

  it('waktu jemput sudah lewat tetap dianggap waktunya (order terlewat tidak menggantung)', () => {
    expect(isScheduledDispatchDue(pickupAt, hoursFromNow(5), 60)).toBe(true);
  });

  it('jeda dari pengaturan dihormati', () => {
    expect(isScheduledDispatchDue(pickupAt, hoursFromNow(2.4), 30)).toBe(false);
    expect(isScheduledDispatchDue(pickupAt, hoursFromNow(2.5), 30)).toBe(true);
  });
});
