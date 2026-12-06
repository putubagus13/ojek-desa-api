import { Role } from '@prisma/client';
import { buildShiftSummary, decideHandoverRead, isShiftRequirementMet } from './shift.rules';

const at = (iso: string): Date => new Date(`2026-12-06T${iso}:00.000Z`);

describe('buildShiftSummary', () => {
  it('menghitung durasi shift dalam menit', () => {
    expect(buildShiftSummary(at('08:00'), at('16:30'))).toEqual({ durationMinutes: 510 });
  });

  it('membulatkan ke menit terdekat', () => {
    const start = at('08:00');

    expect(buildShiftSummary(start, new Date(start.getTime() + 89_000)).durationMinutes).toBe(1);
    expect(buildShiftSummary(start, new Date(start.getTime() + 91_000)).durationMinutes).toBe(2);
  });

  it('tidak pernah negatif walau jam sistem bergeser mundur', () => {
    expect(buildShiftSummary(at('10:00'), at('09:59')).durationMinutes).toBe(0);
  });

  it('mencatat siapa dan kenapa shift ditutup paksa', () => {
    expect(
      buildShiftSummary(at('08:00'), at('09:00'), { by: 'owner-1', reason: 'lupa menutup shift' }),
    ).toEqual({
      durationMinutes: 60,
      forceEnded: { by: 'owner-1', reason: 'lupa menutup shift' },
    });
  });
});

describe('decideHandoverRead', () => {
  const shift = {
    userId: 'admin-1',
    endedAt: at('16:00') as Date | null,
    handoverNote: 'Ada 2 order tertunda' as string | null,
    handoverReadAt: null as Date | null,
  };

  it('OK untuk catatan shift yang sudah berakhir milik admin lain dan belum dibaca', () => {
    expect(decideHandoverRead(shift, 'admin-2')).toBe('OK');
  });

  it('OWN_SHIFT: admin tidak bisa menandai catatan miliknya sendiri', () => {
    expect(decideHandoverRead(shift, 'admin-1')).toBe('OWN_SHIFT');
  });

  it('NOT_ENDED: shift yang masih berjalan belum punya serah terima', () => {
    expect(decideHandoverRead({ ...shift, endedAt: null }, 'admin-2')).toBe('NOT_ENDED');
  });

  it('NO_NOTE: shift tanpa catatan (mis. ditutup paksa tanpa catatan) tidak bisa ditandai', () => {
    expect(decideHandoverRead({ ...shift, handoverNote: null }, 'admin-2')).toBe('NO_NOTE');
    expect(decideHandoverRead({ ...shift, handoverNote: '' }, 'admin-2')).toBe('NO_NOTE');
  });

  it('ALREADY_READ: menandai ulang tidak error (idempoten) tetapi tidak mengubah apa pun', () => {
    expect(decideHandoverRead({ ...shift, handoverReadAt: at('17:00') }, 'admin-2')).toBe(
      'ALREADY_READ',
    );
  });
});

describe('isShiftRequirementMet', () => {
  it('OWNER tidak terikat shift', () => {
    expect(isShiftRequirementMet(Role.OWNER, false)).toBe(true);
  });

  it('ADMIN hanya lolos bila punya shift aktif', () => {
    expect(isShiftRequirementMet(Role.ADMIN, true)).toBe(true);
    expect(isShiftRequirementMet(Role.ADMIN, false)).toBe(false);
  });

  it('COORDINATOR tidak punya shift, jadi tidak pernah lolos aksi yang butuh shift', () => {
    expect(isShiftRequirementMet(Role.COORDINATOR, true)).toBe(false);
  });
});
