import { PrismaClient, Role } from '@prisma/client';
import { z } from 'zod';
import { passwordSchema, personNameSchema, usernameSchema } from '../src/common/dto/fields';
import { hashPassword } from '../src/modules/auth/password-hash';

const DEFAULT_OWNER_NAME = 'Pemilik';

export const ownerSeedSchema = z.object({
  SEED_OWNER_USERNAME: usernameSchema,
  SEED_OWNER_PASSWORD: passwordSchema,
  SEED_OWNER_NAME: personNameSchema.default(DEFAULT_OWNER_NAME),
});

export type OwnerSeedInput = z.infer<typeof ownerSeedSchema>;

export type SeedOwnerResult = 'created' | 'already-exists';

/**
 * Membuat akun OWNER pertama. Aman dijalankan berulang: bila username sudah ada, tidak ada
 * yang diubah (password yang sudah diganti pemiliknya tidak ditimpa oleh nilai di `.env`).
 */
export async function seedOwner(
  prisma: PrismaClient,
  input: OwnerSeedInput,
): Promise<SeedOwnerResult> {
  const username = input.SEED_OWNER_USERNAME;
  const existing = await prisma.user.findUnique({ where: { username } });
  if (existing) return 'already-exists';

  await prisma.$transaction(async (tx) => {
    const owner = await tx.user.create({
      data: {
        username,
        name: input.SEED_OWNER_NAME,
        role: Role.OWNER,
        passwordHash: await hashPassword(input.SEED_OWNER_PASSWORD),
      },
    });
    await tx.auditLog.create({
      data: { action: 'seed.owner_created', entity: 'User', entityId: owner.id },
    });
  });
  return 'created';
}
