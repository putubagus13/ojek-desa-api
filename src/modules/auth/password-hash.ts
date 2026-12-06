import * as argon2 from 'argon2';
import { ARGON2_OPTIONS } from './auth.constants';

/**
 * Fungsi biasa (bukan service) agar bisa dipakai juga oleh `prisma/seed.ts` di luar NestJS
 * dengan parameter yang persis sama.
 */
export function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, { type: argon2.argon2id, ...ARGON2_OPTIONS });
}

/** Hash rusak/tidak dikenali dianggap tidak cocok, bukan error server. */
export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}
