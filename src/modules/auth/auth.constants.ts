import { API_PREFIX } from '../../common/constants/app.constants';

const SECONDS_PER_MINUTE = 60;

/** FR-AUTH-01: access token 15 menit. */
export const ACCESS_TOKEN_TTL_SECONDS = 15 * SECONDS_PER_MINUTE;

/** FR-AUTH-01: refresh token 7 hari (dirotasi tiap dipakai, jadi sliding). */
export const REFRESH_TOKEN_TTL_DAYS = 7;

/**
 * Token yang baru saja dirotasi masih sering dikirim ulang oleh tab lain yang me-refresh
 * bersamaan. Dalam jeda ini pemakaian ulang ditolak biasa; di luar jeda dianggap pencurian.
 */
export const REFRESH_TOKEN_REUSE_GRACE_SECONDS = 10;

export const REFRESH_COOKIE_NAME = 'refresh_token';
/** Cookie hanya dikirim ke endpoint auth, bukan ke setiap request API. */
export const REFRESH_COOKIE_PATH = `/${API_PREFIX}/auth`;

/** FR-AUTH-04: 5 percobaan gagal per 15 menit per username + IP. */
export const LOGIN_MAX_FAILED_ATTEMPTS = 5;
export const LOGIN_LOCK_WINDOW_MINUTES = 15;

/** Percobaan login disimpan di AuditLog dengan entity ini; entityId-nya hash username+IP. */
export const LOGIN_ATTEMPT_ENTITY = 'LoginAttempt';

export const AUTH_AUDIT_ACTIONS = {
  LOGIN: 'auth.login',
  LOGIN_FAILED: 'auth.login_failed',
  LOGOUT: 'auth.logout',
  REFRESH_REUSE_DETECTED: 'auth.refresh_reuse_detected',
} as const;

/** Argon2id dengan konfigurasi minimum rekomendasi OWASP (19 MiB, 2 iterasi, 1 thread). */
export const ARGON2_OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const THROTTLER_DEFAULT = 'default';
export const THROTTLER_LOGIN = 'login';
export const THROTTLE_WINDOW_MS = 60_000;
