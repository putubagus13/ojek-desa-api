import { createHash, randomBytes } from 'node:crypto';
import { REFRESH_TOKEN_TTL_DAYS } from './auth.constants';

const REFRESH_TOKEN_BYTES = 32;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Refresh token berupa string acak 256 bit (bukan JWT); yang disimpan di database hanya hash-nya. */
export function generateRefreshToken(): string {
  return randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
}

/**
 * SHA-256 sudah cukup untuk token acak berentropi tinggi (tidak bisa ditebak lewat kamus),
 * dan cepat karena dicek di setiap refresh. Password memakai argon2 karena entropinya rendah.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function refreshTokenExpiry(now: Date): Date {
  return new Date(now.getTime() + REFRESH_TOKEN_TTL_DAYS * MS_PER_DAY);
}
