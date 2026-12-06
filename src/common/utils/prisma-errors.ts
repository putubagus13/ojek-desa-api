import { Prisma } from '@prisma/client';

const UNIQUE_CONSTRAINT_VIOLATION = 'P2002';

/**
 * Pelanggaran unique constraint (mis. username kembar, atau dua "mulai shift" bersamaan).
 * Constraint database adalah sumber kebenaran; cek `findFirst` di aplikasi saja tidak aman
 * terhadap dua permintaan yang berjalan bersamaan.
 */
export function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === UNIQUE_CONSTRAINT_VIOLATION
  );
}
