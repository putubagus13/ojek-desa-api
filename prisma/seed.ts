import '../src/common/zod-locale';
import { PrismaClient } from '@prisma/client';
import { ownerSeedSchema, seedOwner } from './seed-owner';

/** Dijalankan oleh `pnpm prisma db seed`. Data master (zona, tarif) menyusul di S2. */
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
  } finally {
    await prisma.$disconnect();
  }
}

void main();
