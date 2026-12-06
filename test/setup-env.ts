// Dijalankan Jest sebelum modul aplikasi di-import. ConfigModule memvalidasi env saat
// import, jadi nilai ini tidak bisa diset di dalam file test. process.env menang atas .env.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadLocalEnv, toTestDatabaseUrl } from './helpers/test-database';

process.env.LOG_LEVEL = 'silent';
// Bot aktif dalam mode webhook (tanpa polling); semua panggilan API-nya dicegat FakeTelegram.
process.env.TELEGRAM_BOT_TOKEN = '123456789:TEST_TOKEN_NOT_REAL';
process.env.TELEGRAM_MODE = 'webhook';
process.env.TELEGRAM_WEBHOOK_SECRET = 'rahasia-webhook-uji-0123456789';
// Redis test dipisah dari data dev: nomor database 15 dan awalan kunci sendiri.
process.env.QUEUE_PREFIX = 'ojek-desa-test';
process.env.TELEGRAM_ORDER_GROUP_ID = '-1009999999999';
// Berkas unggahan test tidak boleh bercampur dengan folder uploads asli.
process.env.UPLOAD_DIR = join(tmpdir(), 'ojek-desa-test-uploads');
// Batas laju dilonggarkan agar ratusan request test tidak terkena throttler; test throttler
// khusus menurunkannya sendiri sebelum meng-import aplikasi.
process.env.RATE_LIMIT_PER_MINUTE = '100000';
process.env.LOGIN_RATE_LIMIT_PER_MINUTE = '100000';

loadLocalEnv();
if (process.env.REDIS_URL) {
  const redisUrl = new URL(process.env.REDIS_URL);
  redisUrl.pathname = '/15';
  process.env.REDIS_URL = redisUrl.toString();
}
if (process.env.DATABASE_URL) {
  process.env.DATABASE_URL = toTestDatabaseUrl(process.env.DATABASE_URL);
}
