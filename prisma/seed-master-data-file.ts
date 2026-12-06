import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { MasterDataSummary, masterDataSchema, seedMasterData } from './seed-master-data';

export const DEFAULT_MASTER_DATA_FILE = 'prisma/seed-data/master-data.json';

export type MasterDataFileResult =
  | { status: 'skipped'; file: string }
  | { status: 'invalid'; file: string; problems: string[] }
  | { status: 'seeded'; file: string; summary: MasterDataSummary };

/**
 * Membaca berkas data master (bila ada), memvalidasinya, lalu memuatnya. Berkas yang tidak ada
 * bukan error: data master bersifat opsional saat seed. Berkas yang salah menghentikan seed
 * dengan daftar masalah lengkap agar bisa diperbaiki sekaligus.
 */
export async function seedMasterDataFromFile(
  prisma: PrismaClient,
  file = DEFAULT_MASTER_DATA_FILE,
): Promise<MasterDataFileResult> {
  const path = resolve(file);
  if (!existsSync(path)) return { status: 'skipped', file };

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return { status: 'invalid', file, problems: ['berkas bukan JSON yang valid'] };
  }
  const parsed = masterDataSchema.safeParse(raw);
  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    return { status: 'invalid', file, problems };
  }
  return { status: 'seeded', file, summary: await seedMasterData(prisma, parsed.data) };
}
