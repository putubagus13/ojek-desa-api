import { createHash, randomBytes } from 'node:crypto';

/** Masa berlaku link aktivasi (FR-DRV-02). */
export const ACTIVATION_TTL_HOURS = 24;
const MS_PER_HOUR = 3_600_000;
/** 24 byte acak → 32 karakter base64url; muat dalam batas 64 karakter parameter `/start` Telegram. */
const CODE_BYTES = 24;

/** Kode sekali pakai untuk `t.me/<bot>?start=<kode>`. Hanya karakter yang diizinkan Telegram (A–Z a–z 0–9 _ -). */
export function generateActivationCode(): string {
  return randomBytes(CODE_BYTES).toString('base64url');
}

/**
 * Hash yang disimpan di database. SHA-256 cukup untuk kode acak berentropi tinggi dan berumur 24 jam
 * (bukan password): kebocoran tabel tidak membuka akun, dan pencarian tetap bisa memakai indeks unik.
 */
export function hashActivationCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

export function activationExpiry(now: Date): Date {
  return new Date(now.getTime() + ACTIVATION_TTL_HOURS * MS_PER_HOUR);
}

/** Kode yang tampak seperti kode kami; menolak masukan aneh sebelum menyentuh database. */
export function looksLikeActivationCode(value: string): boolean {
  return /^[A-Za-z0-9_-]{32}$/.test(value);
}
