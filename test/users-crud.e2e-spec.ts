import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { TEST_PASSWORD, createUser, createUserAndLogin, loginAs } from './helpers/factories';

interface UserBody {
  data: Record<string, unknown> & { id: string };
}
interface ListBody {
  data: Record<string, unknown>[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

describe('Users: buat dan daftar (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const ownerAuth = async (): Promise<string> =>
    (await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER })).auth;
  const validBody = {
    username: 'Budi.Admin',
    name: 'Budi Santoso',
    role: 'ADMIN',
    password: 'Sandi-Awal-12345',
  };

  describe('POST /users', () => {
    it('OWNER membuat akun: 201, username dinormalkan, tanpa hash password di respons', async () => {
      const auth = await ownerAuth();

      const res = await api()
        .post('/api/v1/users')
        .set('Authorization', auth)
        .send(validBody)
        .expect(201);

      const { data } = res.body as UserBody;
      expect(data).toMatchObject({
        username: 'budi.admin',
        name: 'Budi Santoso',
        role: 'ADMIN',
        canManualDispatch: false,
        isActive: true,
      });
      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|argon2|Sandi-Awal/);
    });

    it('password disimpan sebagai hash argon2id, dan akun baru bisa login', async () => {
      const auth = await ownerAuth();
      await api().post('/api/v1/users').set('Authorization', auth).send(validBody).expect(201);

      const stored = await prisma.user.findUniqueOrThrow({ where: { username: 'budi.admin' } });
      expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
      expect(stored.passwordHash).not.toContain('Sandi-Awal-12345');
      await loginAs(app, 'budi.admin', 'Sandi-Awal-12345');
    });

    it('tercatat di audit log dengan password tersensor', async () => {
      const auth = await ownerAuth();
      const res = await api()
        .post('/api/v1/users')
        .set('Authorization', auth)
        .send(validBody)
        .expect(201);

      const rows = await prisma.auditLog.findMany({ where: { action: 'user.create' } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ entity: 'User', entityId: (res.body as UserBody).data.id });
      expect(JSON.stringify(rows)).not.toContain('Sandi-Awal-12345');
      expect(rows[0]?.data).toMatchObject({ body: { password: '[REDACTED]' } });
    });

    it('izin dispatch manual hanya berlaku untuk ADMIN: COORDINATOR dipaksa false', async () => {
      const auth = await ownerAuth();

      const admin = await api()
        .post('/api/v1/users')
        .set('Authorization', auth)
        .send({ ...validBody, username: 'adm', canManualDispatch: true })
        .expect(201);
      const coordinator = await api()
        .post('/api/v1/users')
        .set('Authorization', auth)
        .send({ ...validBody, username: 'koor', role: 'COORDINATOR', canManualDispatch: true })
        .expect(201);

      expect((admin.body as UserBody).data.canManualDispatch).toBe(true);
      expect((coordinator.body as UserBody).data.canManualDispatch).toBe(false);
    });

    it('username yang sudah ada (tanpa membedakan huruf) → 409 USERNAME_TAKEN', async () => {
      const auth = await ownerAuth();
      await createUser(prisma, { username: 'budi.admin' });

      const res = await api()
        .post('/api/v1/users')
        .set('Authorization', auth)
        .send(validBody)
        .expect(409);

      expect((res.body as ErrorBody).error.code).toBe('USERNAME_TAKEN');
    });

    it('dua permintaan bersamaan dengan username sama: satu berhasil, satu 409 (bukan 500)', async () => {
      const auth = await ownerAuth();

      const results = await Promise.all([
        api().post('/api/v1/users').set('Authorization', auth).send(validBody),
        api().post('/api/v1/users').set('Authorization', auth).send(validBody),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await prisma.user.count({ where: { username: 'budi.admin' } })).toBe(1);
    });

    it.each([
      ['peran OWNER tidak bisa diberikan lewat API', { role: 'OWNER' }],
      ['peran tidak dikenal', { role: 'SUPERUSER' }],
      ['password < 10 karakter', { password: 'pendek' }],
      ['username terlalu pendek', { username: 'ab' }],
      ['username berisi karakter terlarang', { username: 'budi admin!' }],
      ['nama kosong', { name: '   ' }],
    ])('menolak input tidak valid: %s → 400', async (_label, override) => {
      const auth = await ownerAuth();

      const res = await api()
        .post('/api/v1/users')
        .set('Authorization', auth)
        .send({ ...validBody, ...override })
        .expect(400);

      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
      expect(await prisma.user.count()).toBe(1);
    });
  });

  describe('akses', () => {
    it.each([Role.ADMIN, Role.COORDINATOR])(
      '%s ditolak di semua endpoint users (403)',
      async (role) => {
        const { auth } = await createUserAndLogin(app, prisma, { role });

        await api().get('/api/v1/users').set('Authorization', auth).expect(403);
        await api().post('/api/v1/users').set('Authorization', auth).send(validBody).expect(403);
        await api()
          .patch('/api/v1/users/x')
          .set('Authorization', auth)
          .send({ name: 'x' })
          .expect(403);
        await api()
          .post('/api/v1/users/x/reset-password')
          .set('Authorization', auth)
          .send({ newPassword: TEST_PASSWORD })
          .expect(403);
      },
    );

    it('tanpa login → 401', async () => {
      await api().get('/api/v1/users').expect(401);
      await api().post('/api/v1/users').send(validBody).expect(401);
    });
  });

  describe('GET /users', () => {
    async function seedUsers(): Promise<void> {
      await createUser(prisma, { username: 'andi', name: 'Andi Wijaya', role: Role.ADMIN });
      await createUser(prisma, { username: 'sari', name: 'Sari Dewi', role: Role.COORDINATOR });
      await createUser(prisma, {
        username: 'tono',
        name: 'Tono',
        role: Role.ADMIN,
        isActive: false,
      });
    }

    it('mengembalikan daftar berpaginasi tanpa field rahasia', async () => {
      const auth = await ownerAuth();
      await seedUsers();

      const res = await api()
        .get('/api/v1/users?pageSize=2')
        .set('Authorization', auth)
        .expect(200);

      const body = res.body as ListBody;
      expect(body.meta).toEqual({ page: 1, pageSize: 2, total: 4, totalPages: 2 });
      expect(body.data).toHaveLength(2);
      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|dispatchKey|argon2/);
    });

    it.each([
      ['role=ADMIN', 2],
      ['role=COORDINATOR', 1],
      ['isActive=false', 1],
      ['isActive=true', 3],
      ['q=WIJAYA', 1],
      ['q=sari', 1],
      ['q=tidak-ada-yang-cocok', 0],
      ['role=ADMIN&isActive=true', 1],
    ])('filter "%s" → %i hasil', async (query, expected) => {
      const auth = await ownerAuth();
      await seedUsers();

      const res = await api().get(`/api/v1/users?${query}`).set('Authorization', auth).expect(200);

      expect((res.body as ListBody).meta.total).toBe(expected);
    });

    it.each(['role=BOSS', 'isActive=ya', 'page=0', 'pageSize=500'])(
      'query tidak valid "%s" → 400',
      async (query) => {
        const auth = await ownerAuth();

        await api().get(`/api/v1/users?${query}`).set('Authorization', auth).expect(400);
      },
    );
  });
});
