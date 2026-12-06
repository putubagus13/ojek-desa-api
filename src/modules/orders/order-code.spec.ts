import { formatDailyNumber, formatOrderCode, localDateKey } from './order-code';

describe('localDateKey (kode harian menurut zona waktu aplikasi)', () => {
  it('memakai tanggal setempat, bukan tanggal UTC', () => {
    // 17:00 UTC = 00:00 hari berikutnya di WIB (UTC+7)
    expect(localDateKey(new Date('2026-12-06T16:59:59Z'), 'Asia/Jakarta')).toBe('261206');
    expect(localDateKey(new Date('2026-12-06T17:00:00Z'), 'Asia/Jakarta')).toBe('261207');
  });

  it('WITA (UTC+8) berganti hari satu jam lebih awal dari WIB', () => {
    const instant = new Date('2026-12-06T16:30:00Z');

    expect(localDateKey(instant, 'Asia/Makassar')).toBe('261207');
    expect(localDateKey(instant, 'Asia/Jakarta')).toBe('261206');
  });

  it('pergantian tahun dan bulan', () => {
    expect(localDateKey(new Date('2026-12-31T17:00:00Z'), 'Asia/Jakarta')).toBe('270101');
    expect(localDateKey(new Date('2026-02-28T17:00:00Z'), 'Asia/Jakarta')).toBe('260301');
  });

  it('UTC sendiri', () => {
    expect(localDateKey(new Date('2026-12-06T23:59:59Z'), 'UTC')).toBe('261206');
  });

  it('selalu 6 digit dengan nol di depan', () => {
    expect(localDateKey(new Date('2026-01-05T05:00:00Z'), 'Asia/Jakarta')).toBe('260105');
  });

  it('zona waktu tidak dikenal → RangeError (bukan kode yang salah diam-diam)', () => {
    expect(() => localDateKey(new Date(), 'Mars/Olympus')).toThrow(RangeError);
  });
});

describe('formatOrderCode dan formatDailyNumber', () => {
  it('kode unik global YYMMDD-NNN dan nomor harian #NNN', () => {
    expect(formatOrderCode('261206', 27)).toBe('261206-027');
    expect(formatDailyNumber(27)).toBe('#027');
  });

  it('nomor kecil diberi nol di depan, nomor besar tidak dipotong', () => {
    expect(formatOrderCode('261206', 1)).toBe('261206-001');
    expect(formatOrderCode('261206', 999)).toBe('261206-999');
    expect(formatOrderCode('261206', 1000)).toBe('261206-1000');
    expect(formatDailyNumber(1234)).toBe('#1234');
  });
});
