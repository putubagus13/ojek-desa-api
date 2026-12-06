import { dateToDateKey, parseStatusList } from './order-query.rules';

describe('parseStatusList', () => {
  it('memecah daftar dipisah koma dan membuang spasi', () => {
    expect(parseStatusList('NEW, CONFIRMED ,ASSIGNED')).toEqual(['NEW', 'CONFIRMED', 'ASSIGNED']);
  });

  it('satu status tanpa koma', () => {
    expect(parseStatusList('NEW')).toEqual(['NEW']);
  });

  it('membuang duplikat', () => {
    expect(parseStatusList('NEW,NEW,CONFIRMED')).toEqual(['NEW', 'CONFIRMED']);
  });

  it.each(['', ' ', 'SELESAI', 'NEW,SELESAI', 'new', ',', 'NEW,,CONFIRMED'])(
    'menolak %j',
    (value) => {
      expect(parseStatusList(value)).toBeNull();
    },
  );
});

describe('dateToDateKey', () => {
  it('YYYY-MM-DD → YYMMDD', () => {
    expect(dateToDateKey('2026-12-07')).toBe('261207');
    expect(dateToDateKey('2027-01-05')).toBe('270105');
  });

  it.each(['2026-13-01', '2026-02-30', '2026-12-7', '07-12-2026', '2026/12/07', '', 'kemarin'])(
    'menolak tanggal tidak valid %j',
    (value) => {
      expect(dateToDateKey(value)).toBeNull();
    },
  );

  it('tanggal kabisat yang valid diterima', () => {
    expect(dateToDateKey('2028-02-29')).toBe('280229');
    expect(dateToDateKey('2027-02-29')).toBeNull();
  });
});
