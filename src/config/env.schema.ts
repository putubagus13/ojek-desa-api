// Harus lebih dulu: env divalidasi saat ConfigModule di-import, sebelum bootstrap berjalan.
import '../common/zod-locale';
import { z } from 'zod';

const DEFAULT_PORT = 3000;
const MIN_PORT = 1;
const MAX_PORT = 65535;

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/** HS256 butuh kunci minimal 256 bit; 32 karakter acak sudah memenuhinya. */
const MIN_SECRET_LENGTH = 32;
const PLACEHOLDER_SECRET_PREFIX = 'change-me';

const DEFAULT_RATE_LIMIT_PER_MINUTE = 120;
/** Login lebih ketat karena target brute force; batas gagal per username+IP diatur terpisah. */
const DEFAULT_LOGIN_RATE_LIMIT_PER_MINUTE = 20;

/**
 * Server OSRM publik hanya untuk demo (batas pemakaian wajar, tanpa jaminan). Untuk produksi
 * pasang OSRM sendiri; lihat runbook.
 */
const DEFAULT_ROUTING_BASE_URL = 'https://router.project-osrm.org';

const DEFAULT_UPLOAD_DIR = 'uploads';
const TELEGRAM_TOKEN_PATTERN = /^\d+:[A-Za-z0-9_-]+$/;
const TELEGRAM_CHAT_ID_PATTERN = /^-?\d{5,16}$/;
const DEFAULT_QUEUE_PREFIX = 'ojek-desa';
const TELEGRAM_SECRET_PATTERN = /^[A-Za-z0-9_-]{16,256}$/;

const TRUST_PROXY_PATTERN = /^(true|false|\d+)$/;

/** `true`/`false`, atau jumlah proxy tepercaya di depan aplikasi (mis. `1` untuk satu reverse proxy). */
function parseTrustProxy(value: string): boolean | number {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return Number(value);
}

/** Variabel opsional: `NAMA=` (kosong, seperti di berkas contoh) dianggap tidak diisi, bukan nilai yang salah. */
const optionalEnv = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const positiveInt = (fallback: number): z.ZodDefault<z.ZodCoercedNumber> =>
  z.coerce.number().int().min(1).default(fallback);

/**
 * Skema env aplikasi. Hanya variabel yang dipakai sprint ini; variabel baru
 * (Telegram, routing, elevation) ditambahkan bersama fitur yang memakainya.
 */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(MIN_PORT).max(MAX_PORT).default(DEFAULT_PORT),
    APP_URL: z.url(),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
    JWT_ACCESS_SECRET: z.string().min(MIN_SECRET_LENGTH),
    TRUST_PROXY: z
      .string()
      .default('false')
      .refine((value) => TRUST_PROXY_PATTERN.test(value), {
        message: 'harus "true", "false", atau angka jumlah proxy tepercaya',
      })
      .transform(parseTrustProxy),
    // `maps` = gateway peta sendiri (ADR-0024), `osrm` = OSRM (cadangan). ORS ada di PRD tetapi belum dipasang.
    ROUTING_PROVIDER: z.enum(['osrm', 'maps']).default('osrm'),
    ROUTING_BASE_URL: z.url({ protocol: /^https?$/ }).default(DEFAULT_ROUTING_BASE_URL),
    // Bot Telegram driver. Tanpa token, bot nonaktif (API tetap jalan; berguna untuk test dan dev tanpa bot).
    TELEGRAM_BOT_TOKEN: optionalEnv(
      z.string().regex(TELEGRAM_TOKEN_PATTERN, {
        message: 'bukan token bot Telegram (format 123456:ABC…)',
      }),
    ),
    TELEGRAM_MODE: z.enum(['polling', 'webhook']).default('polling'),
    // Dipakai di path webhook dan header `X-Telegram-Bot-Api-Secret-Token`; karakter yang diizinkan Telegram.
    TELEGRAM_WEBHOOK_SECRET: optionalEnv(
      z
        .string()
        .regex(TELEGRAM_SECRET_PATTERN, { message: 'harus 16–256 karakter A–Z a–z 0–9 _ -' }),
    ),
    // Grup tempat order diposting untuk jendela minat (id supergrup, negatif: -100…). Wajib untuk dispatch otomatis.
    TELEGRAM_ORDER_GROUP_ID: optionalEnv(
      z
        .string()
        .regex(TELEGRAM_CHAT_ID_PATTERN, {
          message: 'harus id chat Telegram (angka, mis. -1001234567890)',
        })
        .transform(Number),
    ),
    // Awalan kunci Redis antrean; bedakan per lingkungan bila berbagi satu Redis.
    QUEUE_PREFIX: z.string().min(1).default(DEFAULT_QUEUE_PREFIX),
    // Secret elevation token (Kunci Dispatch). Kosong → dipakai kunci turunan dari JWT_ACCESS_SECRET.
    JWT_ELEVATION_SECRET: optionalEnv(
      z.string().min(MIN_SECRET_LENGTH, { message: `minimal ${MIN_SECRET_LENGTH} karakter` }),
    ),
    // Folder berkas unggahan (foto driver). Relatif terhadap tempat aplikasi dijalankan; di production pakai volume yang dibackup.
    UPLOAD_DIR: z.string().min(1).default(DEFAULT_UPLOAD_DIR),
    RATE_LIMIT_PER_MINUTE: positiveInt(DEFAULT_RATE_LIMIT_PER_MINUTE),
    LOGIN_RATE_LIMIT_PER_MINUTE: positiveInt(DEFAULT_LOGIN_RATE_LIMIT_PER_MINUTE),
  })
  .refine(
    (env) =>
      !env.TELEGRAM_BOT_TOKEN || env.TELEGRAM_MODE !== 'webhook' || !!env.TELEGRAM_WEBHOOK_SECRET,
    { path: ['TELEGRAM_WEBHOOK_SECRET'], message: 'wajib diisi bila TELEGRAM_MODE=webhook' },
  )
  .refine(
    (env) =>
      env.NODE_ENV !== 'production' || !env.JWT_ACCESS_SECRET.startsWith(PLACEHOLDER_SECRET_PREFIX),
    { path: ['JWT_ACCESS_SECRET'], message: 'tidak boleh memakai nilai contoh di production' },
  );

export type Env = z.infer<typeof envSchema>;

/**
 * Memvalidasi env mentah saat aplikasi start. Jika ada yang salah, aplikasi
 * berhenti dengan daftar nama variabel yang bermasalah.
 *
 * Pesan error sengaja hanya memuat nama variabel dan alasan, bukan nilainya,
 * karena nilai env (mis. password di DATABASE_URL) tidak boleh masuk log.
 */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (result.success) return result.data;

  const problems = result.error.issues.map(
    (issue) => `- ${issue.path.join('.')}: ${issue.message}`,
  );
  throw new Error(`Konfigurasi environment tidak valid:\n${problems.join('\n')}`);
}
