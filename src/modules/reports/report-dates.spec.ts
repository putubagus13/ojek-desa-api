import {
  addDays,
  dateKeyOf,
  inclusiveDays,
  isRealDate,
  localDayStartUtc,
  localToday,
} from './report-dates';

describe('isRealDate', () => {
  it.each(['2026-12-07', '2028-02-29', '2026-01-31'])('%s nyata', (value) => {
    expect(isRealDate(value)).toBe(true);
  });

  it.each([
    '2026-02-30',
    '2027-02-29',
    '2026-13-01',
    '2026-12-32',
    '26-12-07',
    '2026-1-7',
    'bukan',
    '',
  ])('%s bukan tanggal nyata', (value) => {
    expect(isRealDate(value)).toBe(false);
  });
});

describe('addDays dan inclusiveDays', () => {
  it('melewati batas bulan dan tahun', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-12-07', 0)).toBe('2026-12-07');
  });

  it('menghitung kedua ujung', () => {
    expect(inclusiveDays('2026-12-07', '2026-12-07')).toBe(1);
    expect(inclusiveDays('2026-12-01', '2026-12-07')).toBe(7);
    expect(inclusiveDays('2026-12-07', '2026-12-01')).toBe(-5);
  });
});

describe('dateKeyOf', () => {
  it('mengubah ke YYMMDD', () => {
    expect(dateKeyOf('2026-12-07')).toBe('261207');
    expect(dateKeyOf('2027-01-02')).toBe('270102');
  });
});

describe('localToday', () => {
  it('memakai tanggal setempat: 17:30 UTC sudah hari berikutnya di WIB', () => {
    expect(localToday(new Date('2026-12-06T17:30:00Z'), 'Asia/Jakarta')).toBe('2026-12-07');
    expect(localToday(new Date('2026-12-06T16:30:00Z'), 'Asia/Jakarta')).toBe('2026-12-06');
  });
});

describe('localDayStartUtc', () => {
  it.each([
    ['Asia/Jakarta', '2026-12-07', '2026-12-06T17:00:00.000Z'],
    ['Asia/Makassar', '2026-12-07', '2026-12-06T16:00:00.000Z'],
    ['Asia/Jayapura', '2026-12-07', '2026-12-06T15:00:00.000Z'],
    ['UTC', '2026-12-07', '2026-12-07T00:00:00.000Z'],
    ['America/New_York', '2026-07-01', '2026-07-01T04:00:00.000Z'],
    ['America/New_York', '2026-12-01', '2026-12-01T05:00:00.000Z'],
  ])('%s %s → %s', (zone, date, expected) => {
    expect(localDayStartUtc(date, zone).toISOString()).toBe(expected);
  });

  it('hari berikutnya dimulai tepat 24 jam kemudian di zona tanpa DST', () => {
    const start = localDayStartUtc('2026-12-07', 'Asia/Jakarta').getTime();
    const next = localDayStartUtc('2026-12-08', 'Asia/Jakarta').getTime();

    expect(next - start).toBe(86_400_000);
  });
});
