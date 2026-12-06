import { createHash } from 'node:crypto';
import { LOGIN_LOCK_WINDOW_MINUTES, LOGIN_MAX_FAILED_ATTEMPTS } from './auth.constants';

const WINDOW_MS = LOGIN_LOCK_WINDOW_MINUTES * 60 * 1000;
const UNKNOWN_IP = 'unknown';

export interface LoginAttempt {
  at: Date;
  success: boolean;
}

export interface LockStatus {
  locked: boolean;
  retryAfterSeconds: number;
}

/**
 * Kunci hitungan percobaan login (FR-AUTH-04): hash dari `username|ip`. Di-hash agar
 * username yang salah ketik (kadang berisi password) tidak tersimpan mentah di audit log.
 */
export function loginAttemptKey(username: string, ip: string | undefined): string {
  const normalized = `${username.trim().toLowerCase()}|${ip ?? UNKNOWN_IP}`;
  return createHash('sha256').update(normalized).digest('hex');
}

/**
 * Menentukan apakah login untuk satu kunci (username+IP) sedang terkunci: 5 kegagalan dalam
 * 15 menit terakhir. Login berhasil mereset hitungan; kegagalan sebelumnya tidak dihitung.
 * Selama terkunci tidak ada percobaan baru yang dicatat, jadi kunci terbuka otomatis saat
 * kegagalan tertua keluar dari jendela.
 */
export function evaluateLoginLock(attempts: LoginAttempt[], now: Date): LockStatus {
  const windowStart = now.getTime() - WINDOW_MS;
  const recent = attempts
    .filter((attempt) => attempt.at.getTime() > windowStart)
    .sort((a, b) => a.at.getTime() - b.at.getTime());

  const lastSuccess = recent.map((attempt) => attempt.success).lastIndexOf(true);
  const failures = recent.slice(lastSuccess + 1).filter((attempt) => !attempt.success);
  if (failures.length < LOGIN_MAX_FAILED_ATTEMPTS) return { locked: false, retryAfterSeconds: 0 };

  // Kunci terbuka saat hanya tersisa (MAX - 1) kegagalan di jendela, yaitu ketika
  // kegagalan ke-k dari yang tertua keluar.
  const mustExpire = failures[failures.length - LOGIN_MAX_FAILED_ATTEMPTS];
  const unlocksAt = (mustExpire?.at.getTime() ?? now.getTime()) + WINDOW_MS;
  return {
    locked: true,
    retryAfterSeconds: Math.max(1, Math.ceil((unlocksAt - now.getTime()) / 1000)),
  };
}
