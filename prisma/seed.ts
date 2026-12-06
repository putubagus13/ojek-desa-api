import '../src/common/zod-locale';
import { PrismaClient } from '@prisma/client';
import { DEFAULT_MASTER_DATA_FILE, seedMasterDataFromFile } from './seed-master-data-file';
import { ownerSeedSchema, seedOwner } from './seed-owner';

/** Dijalankan oleh `pnpm prisma db seed`: akun OWNER, lalu data master (zona dan patokan) bila berkasnya ada. */
async function main(): Promise<void> {
  const parsed = ownerSeedSchema.safeParse(process.env);
  if (!parsed.success) {
    // Hanya nama variabel dan alasan; nilainya (termasuk password) tidak ditampilkan.
    const problems = parsed.error.issues.map((i) => `- ${i.path.join('.')}: ${i.message}`);
    console.error(`Seed dibatalkan, env belum benar:\n${problems.join('\n')}`);
    process.exitCode = 1;
    return;
  }

  const prisma = new PrismaClient();
  try {
    const result = await seedOwner(prisma, parsed.data);
    console.log(
      result === 'created'
        ? `Akun OWNER "${parsed.data.SEED_OWNER_USERNAME}" dibuat. Segera ganti passwordnya.`
        : `Akun "${parsed.data.SEED_OWNER_USERNAME}" sudah ada; tidak ada yang diubah.`,
    );
    await seedMasterData(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

async function seedMasterData(prisma: PrismaClient): Promise<void> {
  const file = process.env.SEED_MASTER_DATA_FILE ?? DEFAULT_MASTER_DATA_FILE;
  const result = await seedMasterDataFromFile(prisma, file);

  if (result.status === 'skipped') {
    console.log(
      `Data master dilewati: ${file} tidak ada (salin dari master-data.example.json untuk mengisinya).`,
    );
  } else if (result.status === 'invalid') {
    console.error(
      `Data master di ${file} tidak valid:\n${result.problems.map((p) => `- ${p}`).join('\n')}`,
    );
    process.exitCode = 1;
  } else {
    const { zonesCreated, zonesUpdated, landmarksCreated, landmarksUpdated } = result.summary;
    console.log(
      `Data master dimuat: zona ${zonesCreated} baru/${zonesUpdated} diperbarui, patokan ${landmarksCreated} baru/${landmarksUpdated} diperbarui. ` +
        'Hitung jarak lewat POST /api/v1/landmarks/distances/recompute.',
    );
  }
}

void main();
