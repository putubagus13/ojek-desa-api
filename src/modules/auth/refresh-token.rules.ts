import { REFRESH_TOKEN_REUSE_GRACE_SECONDS } from './auth.constants';

export interface RefreshTokenState {
  expiresAt: Date;
  revokedAt: Date | null;
}

/**
 * - `OK`: boleh dirotasi.
 * - `EXPIRED`: habis masa berlaku; login ulang.
 * - `RECENTLY_ROTATED`: baru dicabut, kemungkinan balapan dua tab; tolak tanpa tindakan lanjut.
 * - `REUSED`: sudah lama dicabut tetapi dipakai lagi; kemungkinan dicuri, cabut semua sesi user.
 */
export type RefreshDecision = 'OK' | 'EXPIRED' | 'RECENTLY_ROTATED' | 'REUSED';

/**
 * Memutuskan nasib sebuah refresh token yang dikirim klien (FR-AUTH-02). Status dicabut
 * diperiksa lebih dulu dari kedaluwarsa karena pemakaian ulang token lama adalah sinyal
 * keamanan walau tokennya sudah habis masa berlaku.
 */
export function decideRefresh(token: RefreshTokenState, now: Date): RefreshDecision {
  if (token.revokedAt) {
    const revokedAgoMs = now.getTime() - token.revokedAt.getTime();
    return revokedAgoMs <= REFRESH_TOKEN_REUSE_GRACE_SECONDS * 1000 ? 'RECENTLY_ROTATED' : 'REUSED';
  }
  return token.expiresAt.getTime() <= now.getTime() ? 'EXPIRED' : 'OK';
}
