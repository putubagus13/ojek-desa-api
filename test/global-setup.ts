import { execSync } from 'node:child_process';
import { ensureDatabaseExists, loadLocalEnv, toTestDatabaseUrl } from './helpers/test-database';

/** Menyiapkan database test: dibuat bila belum ada, lalu semua migrasi diterapkan. */
export default async function globalSetup(): Promise<void> {
  loadLocalEnv();
  const baseUrl = process.env.DATABASE_URL;
  if (!baseUrl) throw new Error('DATABASE_URL belum diset (lihat .env.example)');

  const testUrl = toTestDatabaseUrl(baseUrl);
  await ensureDatabaseExists(testUrl);
  execSync('pnpm exec prisma migrate deploy', {
    env: { ...process.env, DATABASE_URL: testUrl },
    stdio: 'pipe',
  });
}
