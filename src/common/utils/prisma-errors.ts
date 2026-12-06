import { Prisma } from '@prisma/client';

const UNIQUE_CONSTRAINT_VIOLATION = 'P2002';
const FOREIGN_KEY_VIOLATION = 'P2003';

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

/**
 * Pelanggaran foreign key (mis. menghapus patokan yang baru saja dipakai order lain). Pengecekan
 * di aplikasi memberi pesan yang jelas; ini jaring pengaman untuk permintaan yang bersamaan.
 */
export function isForeignKeyViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === FOREIGN_KEY_VIOLATION
  );
}
