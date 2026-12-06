// Harus lebih dulu: env divalidasi saat ConfigModule di-import, sebelum bootstrap berjalan.
import '../common/zod-locale';
import { z } from 'zod';

const DEFAULT_PORT = 3000;
const MIN_PORT = 1;
const MAX_PORT = 65535;

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/**
 * Skema env aplikasi. Hanya variabel yang dipakai sprint ini; variabel baru
 * (JWT, Telegram, routing) ditambahkan bersama fitur yang memakainya.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(MIN_PORT).max(MAX_PORT).default(DEFAULT_PORT),
  APP_URL: z.url(),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
});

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
