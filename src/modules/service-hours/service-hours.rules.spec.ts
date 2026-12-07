import {
  CLOSE_REMINDER_MINUTES,
  ServiceHours,
  clockToMinutes,
  dueCloseJobs,
  isServiceOpen,
  localMinutesOfDay,
} from './service-hours.rules';

const HOURS: ServiceHours = { openAt: '05:30', closeAt: '21:00', timeZone: 'Asia/Jakarta' };
/** WIB = UTC+7, jadi 14:00 UTC = 21:00 WIB. */
const wib = (clock: string): Date => {
  const [h = 0, m = 0] = clock.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, 7, h - 7, m));
};

describe('clockToMinutes', () => {
  it.each([
    ['00:00', 0],
    ['05:30', 330],
    ['21:00', 1260],
    ['23:59', 1439],
  ])('%s → %i', (clock, expected) => {
    expect(clockToMinutes(clock)).toBe(expected);
  });
});

describe('localMinutesOfDay', () => {
  it('memakai jam setempat, bukan UTC', () => {
    expect(localMinutesOfDay(new Date('2026-12-07T14:00:00Z'), 'Asia/Jakarta')).toBe(21 * 60);
    expect(localMinutesOfDay(new Date('2026-12-07T14:00:00Z'), 'Asia/Makassar')).toBe(22 * 60);
  });

  it('tengah malam setempat dibaca 0, bukan 24', () => {
    expect(localMinutesOfDay(new Date('2026-12-06T17:00:00Z'), 'Asia/Jakarta')).toBe(0);
  });

  it('zona waktu tidak dikenal → RangeError', () => {
    expect(() => localMinutesOfDay(new Date(), 'Bukan/Zona')).toThrow(RangeError);
  });
});

describe('isServiceOpen', () => {
  it.each([
    ['05:29', false],
    ['05:30', true],
    ['12:00', true],
    ['20:59', true],
    ['21:00', false],
    ['23:30', false],
    ['00:10', false],
  ])('pukul %s → %s', (clock, open) => {
    expect(isServiceOpen(wib(clock), HOURS)).toBe(open);
  });

  it('mengikuti zona waktu aplikasi: 21:30 WITA masih di luar jam, 20:30 WITA masih buka', () => {
    const wita: ServiceHours = { ...HOURS, timeZone: 'Asia/Makassar' };

    expect(isServiceOpen(new Date('2026-12-07T13:30:00Z'), wita)).toBe(false);
    expect(isServiceOpen(new Date('2026-12-07T12:30:00Z'), wita)).toBe(true);
  });
});

describe('dueCloseJobs', () => {
  it('pengingat dimulai tepat 15 menit sebelum tutup dan berakhir saat tutup', () => {
    expect(CLOSE_REMINDER_MINUTES).toBe(15);
    expect(dueCloseJobs(wib('20:44'), HOURS)).toEqual({ reminder: false, close: false });
    expect(dueCloseJobs(wib('20:45'), HOURS)).toEqual({ reminder: true, close: false });
    expect(dueCloseJobs(wib('20:59'), HOURS)).toEqual({ reminder: true, close: false });
  });

  it('penutupan berlaku sejak jam tutup sampai tengah malam, tanpa pengingat', () => {
    expect(dueCloseJobs(wib('21:00'), HOURS)).toEqual({ reminder: false, close: true });
    expect(dueCloseJobs(wib('23:59'), HOURS)).toEqual({ reminder: false, close: true });
  });

  it('dini hari hari berikutnya tidak ada job (hari baru, belum waktunya)', () => {
    expect(dueCloseJobs(wib('00:05'), HOURS)).toEqual({ reminder: false, close: false });
    expect(dueCloseJobs(wib('05:00'), HOURS)).toEqual({ reminder: false, close: false });
  });

  it('jam tutup sangat dini tidak membuat jendela negatif yang selalu benar', () => {
    const early: ServiceHours = { openAt: '00:00', closeAt: '00:10', timeZone: 'Asia/Jakarta' };

    expect(dueCloseJobs(wib('00:00'), early)).toEqual({ reminder: true, close: false });
    expect(dueCloseJobs(wib('00:10'), early)).toEqual({ reminder: false, close: true });
  });
});
