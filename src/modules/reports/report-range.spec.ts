import { MAX_REPORT_DAYS, addDays } from './report-dates';
import { resolveRange } from './report-range';

const TODAY = '2026-12-07';

describe('resolveRange', () => {
  it('tanpa parameter: seminggu terakhir sampai hari ini', () => {
    expect(resolveRange({}, TODAY)).toEqual({ from: '2026-12-01', to: TODAY });
  });

  it('hanya from: sampai hari ini; hanya to: enam hari sebelumnya', () => {
    expect(resolveRange({ from: '2026-12-05' }, TODAY)).toEqual({ from: '2026-12-05', to: TODAY });
    expect(resolveRange({ to: '2026-12-03' }, TODAY)).toEqual({
      from: '2026-11-27',
      to: '2026-12-03',
    });
  });

  it('satu hari (from = to) diterima', () => {
    expect(resolveRange({ from: TODAY, to: TODAY }, TODAY)).toEqual({ from: TODAY, to: TODAY });
  });

  it('rentang terbalik ditolak', () => {
    expect(resolveRange({ from: '2026-12-08', to: '2026-12-07' }, TODAY)).toBe('ORDER');
    expect(resolveRange({ from: '2026-12-09' }, TODAY)).toBe('ORDER');
  });

  it('paling lebar 93 hari, kedua ujung dihitung', () => {
    const to = '2026-12-07';

    expect(resolveRange({ from: addDays(to, -(MAX_REPORT_DAYS - 1)), to }, TODAY)).toMatchObject({
      to,
    });
    expect(resolveRange({ from: addDays(to, -MAX_REPORT_DAYS), to }, TODAY)).toBe('TOO_LONG');
  });
});
