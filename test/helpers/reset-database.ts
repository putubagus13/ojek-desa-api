import { PrismaService } from '../../src/prisma/prisma.service';

/** Mengosongkan semua tabel. Aman karena e2e memakai database `_test` (lihat test-database.ts). */
export async function resetDatabase(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "AuditLog", "RefreshToken", "AdminShift", "AppSetting", "JobRun", "OrderEvent", "Order", "Driver", "Customer", "LandmarkDistance", "Landmark", "ZoneNeighbor", "Zone", "User" RESTART IDENTITY CASCADE',
  );
}
