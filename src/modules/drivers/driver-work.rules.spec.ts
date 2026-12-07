import { DriverWorkStatus } from '@prisma/client';
import { WorkState, applyWorkAction, releasedState, waitingMinutes } from './driver-work.rules';

const NOW = new Date('2026-12-07T10:00:00Z');
const EARLIER = new Date('2026-12-07T09:00:00Z');
const state = (
  workStatus: DriverWorkStatus,
  zoneId: string | null = null,
  readySince: Date | null = null,
): WorkState => ({
  workStatus,
  zoneId,
  readySince,
});

describe('applyWorkAction', () => {
  it.each(['OFF', 'BREAK', 'UNRESPONSIVE'] as const)(
    'GO_ON dari %s → READY di zona itu, readySince = sekarang',
    (from) => {
      const result = applyWorkAction(state(from), { type: 'GO_ON', zoneId: 'z1' }, NOW);

      expect(result).toEqual({
        ok: true,
        next: { workStatus: 'READY', zoneId: 'z1', readySince: NOW },
      });
    },
  );

  it('GO_ON saat sudah READY idempoten: readySince tidak ter-reset, zona bisa berganti', () => {
    const result = applyWorkAction(
      state('READY', 'z1', EARLIER),
      { type: 'GO_ON', zoneId: 'z2' },
      NOW,
    );

    expect(result).toEqual({
      ok: true,
      next: { workStatus: 'READY', zoneId: 'z2', readySince: EARLIER },
    });
  });

  it('MOVE_ZONE hanya untuk READY dan tidak mengubah readySince', () => {
    expect(
      applyWorkAction(state('READY', 'z1', EARLIER), { type: 'MOVE_ZONE', zoneId: 'z2' }, NOW),
    ).toEqual({
      ok: true,
      next: { workStatus: 'READY', zoneId: 'z2', readySince: EARLIER },
    });
    for (const from of ['OFF', 'BREAK', 'UNRESPONSIVE'] as const) {
      expect(applyWorkAction(state(from, 'z1'), { type: 'MOVE_ZONE', zoneId: 'z2' }, NOW)).toEqual({
        ok: false,
        reason: 'NOT_READY',
      });
    }
  });

  it('TAKE_BREAK dari READY → BREAK, zona dipertahankan, lama menunggu dihentikan; dari BREAK idempoten', () => {
    const fromReady = applyWorkAction(state('READY', 'z1', EARLIER), { type: 'TAKE_BREAK' }, NOW);
    const again = applyWorkAction(state('BREAK', 'z1'), { type: 'TAKE_BREAK' }, NOW);

    expect(fromReady).toEqual({
      ok: true,
      next: { workStatus: 'BREAK', zoneId: 'z1', readySince: null },
    });
    expect(again).toEqual(fromReady.ok ? { ok: true, next: fromReady.next } : fromReady);
  });

  it.each(['OFF', 'UNRESPONSIVE'] as const)(
    'TAKE_BREAK dari %s ditolak (harus ON dulu)',
    (from) => {
      expect(applyWorkAction(state(from), { type: 'TAKE_BREAK' }, NOW)).toEqual({
        ok: false,
        reason: 'NOT_READY',
      });
    },
  );

  it.each(['READY', 'BREAK', 'UNRESPONSIVE', 'OFF'] as const)(
    'GO_OFF dari %s → OFF tanpa zona',
    (from) => {
      expect(applyWorkAction(state(from, 'z1', EARLIER), { type: 'GO_OFF' }, NOW)).toEqual({
        ok: true,
        next: { workStatus: 'OFF', zoneId: null, readySince: null },
      });
    },
  );

  it.each([
    { type: 'GO_ON', zoneId: 'z1' },
    { type: 'GO_OFF' },
    { type: 'TAKE_BREAK' },
    { type: 'MOVE_ZONE', zoneId: 'z1' },
  ] as const)('driver BUSY menolak $type', (action) => {
    expect(applyWorkAction(state('BUSY', 'z1'), action, NOW)).toEqual({
      ok: false,
      reason: 'BUSY',
    });
  });
});

describe('applyWorkAction: hasil hanya berisi kolom status kerja', () => {
  it.each([
    { type: 'GO_ON', zoneId: 'z2' },
    { type: 'MOVE_ZONE', zoneId: 'z2' },
    { type: 'TAKE_BREAK' },
    { type: 'GO_OFF' },
  ] as const)('$type tidak ikut membawa kolom lain dari baris driver', (action) => {
    const fullRow = {
      ...state('READY', 'z1', EARLIER),
      id: 'd1',
      name: 'Made',
      telegramUserId: 1n,
      zone: { id: 'z1' },
    };

    const result = applyWorkAction(fullRow, action, NOW);

    expect(result.ok && Object.keys(result.next).sort()).toEqual([
      'readySince',
      'workStatus',
      'zoneId',
    ]);
  });
});

describe('waitingMinutes', () => {
  it('menghitung menit sejak READY, dibulatkan ke bawah', () => {
    expect(waitingMinutes({ workStatus: 'READY', readySince: EARLIER }, NOW)).toBe(60);
    expect(
      waitingMinutes({ workStatus: 'READY', readySince: new Date(NOW.getTime() - 119_000) }, NOW),
    ).toBe(1);
  });

  it.each(['OFF', 'BUSY', 'BREAK', 'UNRESPONSIVE'] as const)(
    '%s tidak sedang menunggu',
    (workStatus) => {
      expect(waitingMinutes({ workStatus, readySince: EARLIER }, NOW)).toBeNull();
    },
  );

  it('tidak pernah negatif', () => {
    expect(
      waitingMinutes({ workStatus: 'READY', readySince: new Date(NOW.getTime() + 5_000) }, NOW),
    ).toBe(0);
  });
});

describe('releasedState', () => {
  const now = new Date('2026-12-07T10:00:00Z');

  it('layanan buka dan ada zona → READY dengan waktu siap dihitung ulang', () => {
    expect(releasedState('zona-a', now, true)).toEqual({
      workStatus: 'READY',
      readySince: now,
      lastActivityAt: now,
    });
  });

  it('layanan tutup → OFF walau punya zona (tidak kembali menunggu order)', () => {
    expect(releasedState('zona-a', now, false)).toEqual({
      workStatus: 'OFF',
      readySince: null,
      lastActivityAt: now,
    });
  });

  it('tanpa zona → OFF walau layanan buka (READY wajib punya zona)', () => {
    expect(releasedState(null, now, true).workStatus).toBe('OFF');
  });
});
