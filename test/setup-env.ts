// Dijalankan Jest sebelum modul aplikasi di-import. ConfigModule memvalidasi env saat
// import, jadi nilai ini tidak bisa diset di dalam file test. process.env menang atas .env.
import { loadLocalEnv, toTestDatabaseUrl } from './helpers/test-database';

process.env.LOG_LEVEL = 'silent';

loadLocalEnv();
if (process.env.DATABASE_URL) {
  process.env.DATABASE_URL = toTestDatabaseUrl(process.env.DATABASE_URL);
}
