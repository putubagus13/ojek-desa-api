import { PrismaClient } from '@prisma/client';

const SAFE_DATABASE_NAME = /^[A-Za-z0-9_]+$/;
const TEST_SUFFIX = '_test';
const MAINTENANCE_DATABASE = 'postgres';

/** Memuat `.env` bila ada (lokal). Di CI env sudah diset; nilai yang sudah ada tidak ditimpa. */
export function loadLocalEnv(): void {
  try {
    process.loadEnvFile('.env');
  } catch {
    // tidak ada .env: pakai environment yang sudah ada
  }
}

function replaceDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

/**
 * Test e2e memakai database terpisah (`<nama>_test`) agar `TRUNCATE` antar test tidak
 * menghapus data development.
 */
export function toTestDatabaseUrl(url: string): string {
  const name = new URL(url).pathname.replace(/^\//, '');
  if (!SAFE_DATABASE_NAME.test(name))
    throw new Error('Nama database pada DATABASE_URL tidak valid');
  return replaceDatabase(url, name.endsWith(TEST_SUFFIX) ? name : `${name}${TEST_SUFFIX}`);
}

/** Membuat database test bila belum ada (butuh hak CREATEDB; user bawaan compose superuser). */
export async function ensureDatabaseExists(url: string): Promise<void> {
  const name = new URL(url).pathname.replace(/^\//, '');
  if (!SAFE_DATABASE_NAME.test(name)) throw new Error('Nama database test tidak valid');

  const admin = new PrismaClient({ datasourceUrl: replaceDatabase(url, MAINTENANCE_DATABASE) });
  try {
    const rows = await admin.$queryRaw<{ present: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = ${name}) AS present`;
    if (!rows[0]?.present) await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.$disconnect();
  }
}
