import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, authRequests, useE2eApp } from './helpers/e2e-app';
import { TEST_PASSWORD, createUser, createUserAndLogin, loginAs } from './helpers/factories';

interface UserBody {
  data: Record<string, unknown>;
}

describe('Users: ubah, nonaktifkan, dan reset password (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const owner = (): ReturnType<typeof createUserAndLogin> =>
    createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });
  const patch = (auth: string, id: string, body: object): request.Test =>
    api().patch(`/api/v1/users/${id}`).set('Authorization', auth).send(body);

  describe('PATCH /users/:id', () => {
    it('mengubah nama, peran, dan izin; mencatat kondisi sebelum dan sesudah di audit', async () => {
      const { auth } = await owner();
      const target = await createUser(prisma, { username: 'budi', name: 'Budi', role: Role.ADMIN });

      const res = await patch(auth, target.id, {
        name: 'Budi Baru',
        canManualDispatch: true,
      }).expect(200);

      expect((res.body as UserBody).data).toMatchObject({
        name: 'Budi Baru',
        canManualDispatch: true,
      });
      const [row] = await prisma.auditLog.findMany({ where: { action: 'user.update' } });
      expect(row).toMatchObject({ entity: 'User', entityId: target.id });
      expect(row?.data).toEqual({
        body: { name: 'Budi Baru', canManualDispatch: true },
        before: expect.objectContaining({ name: 'Budi', canManualDispatch: false }) as object,
      });
    });

    it('memindahkan ADMIN ke COORDINATOR otomatis mencabut izin dispatch manual', async () => {
      const { auth } = await owner();
      const target = await createUser(prisma, { role: Role.ADMIN, canManualDispatch: true });

      const res = await patch(auth, target.id, { role: 'COORDINATOR' }).expect(200);

      expect((res.body as UserBody).data).toMatchObject({
        role: 'COORDINATOR',
        canManualDispatch: false,
      });
    });

    it('mass-assignment aman: field di luar skema (username, passwordHash, id) diabaikan', async () => {
      const { auth } = await owner();
      const target = await createUser(prisma, { username: 'budi' });
      const before = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });

      await patch(auth, target.id, {
        name: 'Baru',
        username: 'hacker',
        passwordHash: 'x',
        id: 'lain',
      }).expect(200);

      const after = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
      expect(after.username).toBe('budi');
      expect(after.passwordHash).toBe(before.passwordHash);
      expect(after.name).toBe('Baru');
    });

    it.each([
      ['body kosong', {}],
      ['peran OWNER', { role: 'OWNER' }],
      ['nama kosong', { name: '' }],
      ['isActive bukan boolean', { isActive: 'ya' }],
    ])('menolak %s → 400', async (_label, body) => {
      const { auth } = await owner();
      const target = await createUser(prisma);

      const res = await patch(auth, target.id, body).expect(400);

      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
    });

    it('user tidak ada → 404 USER_NOT_FOUND', async () => {
      const { auth } = await owner();

      const res = await patch(auth, 'tidak-ada', { name: 'x' }).expect(404);

      expect((res.body as ErrorBody).error.code).toBe('USER_NOT_FOUND');
    });
  });

  describe('menonaktifkan akun', () => {
    it('sesi lama benar-benar dicabut: tidak hidup kembali ketika akun diaktifkan lagi', async () => {
      const { auth } = await owner();
      const target = await createUser(prisma, { username: 'budi' });
      const oldSession = await loginAs(app, 'budi');

      await patch(auth, target.id, { isActive: false }).expect(200);
      await patch(auth, target.id, { isActive: true }).expect(200);

      await authRequests(app).refresh(oldSession.cookie).expect(401);
      const active = await prisma.refreshToken.count({
        where: { userId: target.id, revokedAt: null },
      });
      expect(active).toBe(0);
    });

    it('mengakhiri semua sesi: access token ditolak, refresh dicabut, login ditolak', async () => {
      const { auth } = await owner();
      const target = await createUser(prisma, { username: 'budi' });
      const phone = await loginAs(app, 'budi');
      await api()
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${phone.accessToken}`)
        .expect(200);

      await patch(auth, target.id, { isActive: false }).expect(200);

      await api()
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${phone.accessToken}`)
        .expect(401);
      await authRequests(app).refresh(phone.cookie).expect(401);
      await authRequests(app).login('budi', TEST_PASSWORD).expect(401);
    });

    it('akun bisa diaktifkan kembali dan login lagi', async () => {
      const { auth } = await owner();
      const target = await createUser(prisma, { username: 'budi', isActive: false });

      await patch(auth, target.id, { isActive: true }).expect(200);

      await loginAs(app, 'budi');
    });

    it('ditolak bila user masih punya shift aktif → 409 USER_HAS_ACTIVE_SHIFT, tidak ada yang berubah', async () => {
      const { auth } = await owner();
      const target = await createUser(prisma, { username: 'budi' });
      await prisma.adminShift.create({ data: { userId: target.id } });

      const res = await patch(auth, target.id, { isActive: false }).expect(409);

      expect((res.body as ErrorBody).error.code).toBe('USER_HAS_ACTIVE_SHIFT');
      expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).isActive).toBe(
        true,
      );
    });

    it('OWNER tidak bisa menonaktifkan dirinya sendiri → 409 CANNOT_DEACTIVATE_SELF', async () => {
      const { auth, user } = await owner();

      const res = await patch(auth, user.id, { isActive: false }).expect(409);

      expect((res.body as ErrorBody).error.code).toBe('CANNOT_DEACTIVATE_SELF');
    });

    it('peran dan status akun OWNER lain dilindungi → 409 OWNER_ACCOUNT_PROTECTED, nama tetap bisa diubah', async () => {
      const { auth } = await owner();
      const other = await createUser(prisma, { username: 'owner2', role: Role.OWNER });

      const blocked = await patch(auth, other.id, { role: 'ADMIN' }).expect(409);
      await patch(auth, other.id, { name: 'Nama Baru' }).expect(200);

      expect((blocked.body as ErrorBody).error.code).toBe('OWNER_ACCOUNT_PROTECTED');
    });
  });

  describe('POST /users/:id/reset-password', () => {
    const reset = (auth: string, id: string, body: object): request.Test =>
      api().post(`/api/v1/users/${id}/reset-password`).set('Authorization', auth).send(body);

    it('password baru berlaku, yang lama tidak, dan semua sesi lama berakhir', async () => {
      const { auth } = await owner();
      const target = await createUser(prisma, { username: 'budi' });
      const oldSession = await loginAs(app, 'budi');

      const res = await reset(auth, target.id, { newPassword: 'Password-Baru-9876' }).expect(200);

      expect(res.body).toEqual({ data: null });
      await authRequests(app).login('budi', TEST_PASSWORD).expect(401);
      await loginAs(app, 'budi', 'Password-Baru-9876');
      await authRequests(app).refresh(oldSession.cookie).expect(401);
    });

    it('password baru tidak pernah masuk audit log atau respons', async () => {
      const { auth } = await owner();
      const target = await createUser(prisma);

      const res = await reset(auth, target.id, { newPassword: 'Password-Baru-9876' }).expect(200);

      const rows = await prisma.auditLog.findMany({ where: { action: 'user.reset_password' } });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.entityId).toBe(target.id);
      expect(JSON.stringify(rows) + JSON.stringify(res.body)).not.toContain('Password-Baru-9876');
    });

    it('password terlalu pendek → 400 dan password lama tetap berlaku', async () => {
      const { auth } = await owner();
      const target = await createUser(prisma, { username: 'budi' });

      await reset(auth, target.id, { newPassword: 'pendek' }).expect(400);

      await loginAs(app, 'budi');
    });

    it('user tidak ada → 404 USER_NOT_FOUND', async () => {
      const { auth } = await owner();

      const res = await reset(auth, 'tidak-ada', { newPassword: 'Password-Baru-9876' }).expect(404);

      expect((res.body as ErrorBody).error.code).toBe('USER_NOT_FOUND');
    });
  });

  it('Swagger memuat endpoint users', async () => {
    const res = await api().get('/api/docs-json').expect(200);

    const paths = Object.keys((res.body as { paths: object }).paths);
    expect(paths).toEqual(
      expect.arrayContaining([
        '/api/v1/users',
        '/api/v1/users/{id}',
        '/api/v1/users/{id}/reset-password',
      ]),
    );
  });
});
