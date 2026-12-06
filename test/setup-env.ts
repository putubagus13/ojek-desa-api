// Dijalankan Jest sebelum modul aplikasi di-import. ConfigModule memvalidasi env saat
// import, jadi nilai ini tidak bisa diset di dalam file test. process.env menang atas .env.
import { loadLocalEnv, toTestDatabaseUrl } from './helpers/test-database';

process.env.LOG_LEVEL = 'silent';
// Batas laju dilonggarkan agar ratusan request test tidak terkena throttler; test throttler
// khusus menurunkannya sendiri sebelum meng-import aplikasi.
process.env.RATE_LIMIT_PER_MINUTE = '100000';
process.env.LOGIN_RATE_LIMIT_PER_MINUTE = '100000';

loadLocalEnv();
if (process.env.DATABASE_URL) {
  process.env.DATABASE_URL = toTestDatabaseUrl(process.env.DATABASE_URL);
}
