import { REFRESH_TOKEN_REUSE_GRACE_SECONDS } from './auth.constants';
import { decideRefresh } from './refresh-token.rules';

const NOW = new Date('2026-12-06T10:00:00.000Z');
const secondsFromNow = (seconds: number): Date => new Date(NOW.getTime() + seconds * 1000);

describe('decideRefresh', () => {
  it('OK untuk token aktif yang belum kedaluwarsa', () => {
    expect(decideRefresh({ expiresAt: secondsFromNow(3600), revokedAt: null }, NOW)).toBe('OK');
  });

  it('EXPIRED bila sudah lewat masa berlaku', () => {
    expect(decideRefresh({ expiresAt: secondsFromNow(-1), revokedAt: null }, NOW)).toBe('EXPIRED');
  });

  it('EXPIRED tepat pada detik kedaluwarsa (batas dihitung kedaluwarsa)', () => {
    expect(decideRefresh({ expiresAt: NOW, revokedAt: null }, NOW)).toBe('EXPIRED');
  });

  it('RECENTLY_ROTATED bila baru dicabut dalam jeda toleransi (tab lain me-refresh bersamaan)', () => {
    const revokedAt = secondsFromNow(-REFRESH_TOKEN_REUSE_GRACE_SECONDS);

    expect(decideRefresh({ expiresAt: secondsFromNow(3600), revokedAt }, NOW)).toBe(
      'RECENTLY_ROTATED',
    );
  });

  it('REUSED bila dicabut lebih lama dari jeda toleransi (indikasi token dicuri)', () => {
    const revokedAt = secondsFromNow(-(REFRESH_TOKEN_REUSE_GRACE_SECONDS + 1));

    expect(decideRefresh({ expiresAt: secondsFromNow(3600), revokedAt }, NOW)).toBe('REUSED');
  });

  it('token yang dicabut tetap REUSED walau sudah kedaluwarsa', () => {
    const revokedAt = secondsFromNow(-3600);

    expect(decideRefresh({ expiresAt: secondsFromNow(-60), revokedAt }, NOW)).toBe('REUSED');
  });
});
