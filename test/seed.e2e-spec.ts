import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { ownerSeedSchema, seedOwner } from '../prisma/seed-owner';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { useE2eApp } from './helpers/e2e-app';

const input = ownerSeedSchema.parse({
  SEED_OWNER_USERNAME: 'Owner',
  SEED_OWNER_PASSWORD: 'Sandi-Pemilik-123',
});

describe('Seed OWNER (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  it('membuat OWNER dengan username huruf kecil, password ter-hash, dan jejak audit', async () => {
    await expect(seedOwner(prisma, input)).resolves.toBe('created');

    const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } });
    expect(owner).toMatchObject({ role: Role.OWNER, name: 'Pemilik', isActive: true });
    expect(owner.passwordHash).toMatch(/^\$argon2id\$/);
    expect(owner.passwordHash).not.toContain('Sandi-Pemilik-123');
    expect(await prisma.auditLog.count({ where: { action: 'seed.owner_created' } })).toBe(1);
  });

  it('akun hasil seed bisa login lewat API', async () => {
    await seedOwner(prisma, input);

    const res = await request(httpServer(app))
      .post('/api/v1/auth/login')
      .send({ username: 'owner', password: 'Sandi-Pemilik-123' })
      .expect(200);

    expect(res.body).toMatchObject({ data: { user: { username: 'owner', role: 'OWNER' } } });
  });

  it('idempoten: dijalankan lagi tidak menimpa akun (password yang sudah diganti tetap)', async () => {
    await seedOwner(prisma, input);
    const before = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } });

    await expect(seedOwner(prisma, input)).resolves.toBe('already-exists');

    const after = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } });
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'seed.owner_created' } })).toBe(1);
  });

  it.each([
    [
      'username terlalu pendek',
      { SEED_OWNER_USERNAME: 'ab', SEED_OWNER_PASSWORD: 'Sandi-Pemilik-123' },
    ],
    ['password terlalu pendek', { SEED_OWNER_USERNAME: 'owner', SEED_OWNER_PASSWORD: 'pendek' }],
    ['password hilang', { SEED_OWNER_USERNAME: 'owner' }],
  ])('menolak env seed yang tidak valid: %s', (_label, env) => {
    expect(ownerSeedSchema.safeParse(env).success).toBe(false);
  });
});
