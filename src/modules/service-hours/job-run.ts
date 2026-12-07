import { PrismaService } from '../../prisma/prisma.service';

/**
 * Mengklaim job harian: hanya satu pemanggil per (`name`, `dayKey`) yang mendapat `true`, walau API
 * restart atau berjalan lebih dari satu instance. Dipakai job yang tidak idempoten (mis. mengirim
 * pengingat), supaya tidak terkirim dua kali pada hari yang sama.
 */
export async function claimDailyJob(
  prisma: Pick<PrismaService, 'jobRun'>,
  name: string,
  dayKey: string,
): Promise<boolean> {
  const { count } = await prisma.jobRun.createMany({
    data: [{ name, dayKey }],
    skipDuplicates: true,
  });
  return count === 1;
}
