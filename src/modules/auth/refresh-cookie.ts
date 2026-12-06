import type { CookieOptions } from 'express';
import { REFRESH_COOKIE_PATH, REFRESH_TOKEN_TTL_DAYS } from './auth.constants';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Cookie refresh token: tidak terbaca JavaScript (httpOnly), tidak ikut request lintas situs
 * (SameSite=Strict, sekaligus pertahanan CSRF untuk endpoint refresh), dan hanya dikirim ke
 * `/api/v1/auth`. `Secure` dimatikan di luar production karena dev memakai HTTP.
 */
export function refreshCookieOptions(isProduction: boolean): CookieOptions {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    maxAge: REFRESH_TOKEN_TTL_DAYS * MS_PER_DAY,
  };
}

/** Browser hanya menghapus cookie bila atribut path/secure/sameSite sama dengan saat dibuat. */
export function clearRefreshCookieOptions(isProduction: boolean): CookieOptions {
  const { maxAge, ...options } = refreshCookieOptions(isProduction);
  void maxAge;
  return options;
}
