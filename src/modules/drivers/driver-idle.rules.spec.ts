import { IdleState, idleAction, pendingQuestion } from './driver-idle.rules';

const NOW = new Date('2026-12-07T10:00:00Z');
const THRESHOLDS = { checkMin: 120, answerMin: 10 };
const minutesAgo = (m: number): Date => new Date(NOW.getTime() - m * 60_000);
const ready = (over: Partial<IdleState> = {}): IdleState => ({
  workStatus: 'READY',
  lastActivityAt: minutesAgo(30),
  readySince: minutesAgo(30),
  idleAskedAt: null,
  ...over,
});

describe('idleAction', () => {
  it('driver baru saja aktif tidak ditanya', () => {
    expect(idleAction(ready(), NOW, THRESHOLDS)).toBe('NONE');
  });

  it('tepat di batas 120 menit tanpa aktivitas → ASK; 119 menit belum', () => {
    expect(idleAction(ready({ lastActivityAt: minutesAgo(119) }), NOW, THRESHOLDS)).toBe('NONE');
    expect(idleAction(ready({ lastActivityAt: minutesAgo(120) }), NOW, THRESHOLDS)).toBe('ASK');
  });

  it('tanpa catatan aktivitas, memakai waktu siap sebagai acuan', () => {
    expect(
      idleAction(ready({ lastActivityAt: null, readySince: minutesAgo(200) }), NOW, THRESHOLDS),
    ).toBe('ASK');
  });

  it('tanpa aktivitas maupun waktu siap → tidak ada tindakan (tidak ada acuan)', () => {
    expect(idleAction(ready({ lastActivityAt: null, readySince: null }), NOW, THRESHOLDS)).toBe(
      'NONE',
    );
  });

  it('sudah ditanya: menunggu sampai batas jawab, lalu UNRESPONSIVE', () => {
    const asked = (m: number): IdleState =>
      ready({ lastActivityAt: minutesAgo(300), idleAskedAt: minutesAgo(m) });

    expect(idleAction(asked(9), NOW, THRESHOLDS)).toBe('NONE');
    expect(idleAction(asked(10), NOW, THRESHOLDS)).toBe('MARK_UNRESPONSIVE');
    expect(idleAction(asked(45), NOW, THRESHOLDS)).toBe('MARK_UNRESPONSIVE');
  });

  it('sudah ditanya tidak ditanya lagi walau aktivitas sangat lama', () => {
    expect(
      idleAction(
        ready({ lastActivityAt: minutesAgo(900), idleAskedAt: minutesAgo(2) }),
        NOW,
        THRESHOLDS,
      ),
    ).toBe('NONE');
  });

  it.each(['OFF', 'BUSY', 'BREAK', 'UNRESPONSIVE'] as const)(
    '%s tidak pernah ditanya atau ditandai, berapa pun lamanya',
    (workStatus) => {
      const driver = ready({
        workStatus,
        lastActivityAt: minutesAgo(900),
        idleAskedAt: minutesAgo(60),
      });

      expect(idleAction(driver, NOW, THRESHOLDS)).toBe('NONE');
    },
  );

  it('ambang dari pengaturan dihormati', () => {
    const driver = ready({ lastActivityAt: minutesAgo(15) });

    expect(idleAction(driver, NOW, { checkMin: 10, answerMin: 5 })).toBe('ASK');
    expect(idleAction(driver, NOW, { checkMin: 20, answerMin: 5 })).toBe('NONE');
  });
});

describe('aktivitas setelah ditanya dianggap jawaban', () => {
  it('penanda lama dengan aktivitas yang lebih baru diabaikan: tidak langsung UNRESPONSIVE', () => {
    const driver = ready({ idleAskedAt: minutesAgo(60), lastActivityAt: minutesAgo(5) });

    expect(pendingQuestion(driver)).toBeNull();
    expect(idleAction(driver, NOW, THRESHOLDS)).toBe('NONE');
  });

  it('setelah aktivitas itu pun lama tidak ada aktivitas, driver ditanya lagi', () => {
    const driver = ready({ idleAskedAt: minutesAgo(400), lastActivityAt: minutesAgo(130) });

    expect(idleAction(driver, NOW, THRESHOLDS)).toBe('ASK');
  });

  it('aktivitas sebelum pertanyaan tidak membatalkan pertanyaan', () => {
    const driver = ready({ idleAskedAt: minutesAgo(11), lastActivityAt: minutesAgo(131) });

    expect(pendingQuestion(driver)).toEqual(minutesAgo(11));
    expect(idleAction(driver, NOW, THRESHOLDS)).toBe('MARK_UNRESPONSIVE');
  });
});
