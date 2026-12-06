import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { hashToken } from '../src/modules/auth/token.utils';
import { PrismaService } from '../src/prisma/prisma.service';
import { TEST_PASSWORD, createUser, loginAs } from './helpers/factories';
import { ErrorBody, authRequests, rawTokenOf, useE2eApp } from './helpers/e2e-app';

describe('Auth: login dan penguncian (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });
  const requests = (): ReturnType<typeof authRequests> => authRequests(app);
  const api = (): ReturnType<typeof request> => requests().api();
  const login = (username: string, password: string): request.Test =>
    requests().login(username, password);

  describe('POST /auth/login', () => {
    it('berhasil: mengembalikan access token + profil, dan menyetel cookie refresh yang aman', async () => {
      const user = await createUser(prisma, { username: 'budi', name: 'Budi', role: Role.ADMIN });

      const res = await login('budi', TEST_PASSWORD).expect(200);

      const body = res.body as { data: { accessToken: string; expiresIn: number; user: object } };
      expect(body.data.expiresIn).toBe(900);
      expect(body.data.accessToken.split('.')).toHaveLength(3);
      expect(body.data.user).toEqual({
        id: user.id,
        username: 'budi',
        name: 'Budi',
        role: 'ADMIN',
        canManualDispatch: false,
      });
      const cookie = (res.headers['set-cookie'] as unknown as string[])[0] ?? '';
      expect(cookie).toMatch(/^refresh_token=[A-Za-z0-9_-]{43};/);
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Strict');
      expect(cookie).toContain('Path=/api/v1/auth');
    });

    it('tidak pernah mengirim hash password ke klien', async () => {
      await createUser(prisma, { username: 'budi' });

      const res = await login('budi', TEST_PASSWORD).expect(200);

      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|argon2/i);
    });

    it('menyimpan hanya hash refresh token di database, bukan token aslinya', async () => {
      await createUser(prisma, { username: 'budi' });

      const session = await loginAs(app, 'budi');

      const stored = await prisma.refreshToken.findMany();
      expect(stored).toHaveLength(1);
      expect(stored[0]?.tokenHash).toBe(hashToken(rawTokenOf(session.cookie)));
      expect(JSON.stringify(stored)).not.toContain(rawTokenOf(session.cookie));
    });

    it('username tidak membedakan huruf besar/kecil dan spasi di tepi', async () => {
      await createUser(prisma, { username: 'budi' });

      await login('  BUDI ', TEST_PASSWORD).expect(200);
    });

    it('semua kegagalan menghasilkan respons identik (tidak membocorkan akun mana yang ada)', async () => {
      await createUser(prisma, { username: 'aktif' });
      await createUser(prisma, { username: 'nonaktif', isActive: false });

      const wrongPassword = await login('aktif', 'salah-salah-123').expect(401);
      const unknownUser = await login('tidak-ada', TEST_PASSWORD).expect(401);
      const inactive = await login('nonaktif', TEST_PASSWORD).expect(401);

      expect(wrongPassword.body).toEqual({
        error: { code: 'INVALID_CREDENTIALS', message: 'Username atau password salah' },
      });
      expect(unknownUser.body).toEqual(wrongPassword.body);
      expect(inactive.body).toEqual(wrongPassword.body);
      expect(wrongPassword.headers['set-cookie']).toBeUndefined();
    });

    it('menolak body tanpa password dengan 400 VALIDATION_ERROR', async () => {
      const res = await api().post('/api/v1/auth/login').send({ username: 'budi' }).expect(400);

      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
    });

    it('mencatat login berhasil di audit log untuk user tersebut', async () => {
      const user = await createUser(prisma, { username: 'budi' });

      await loginAs(app, 'budi');

      const rows = await prisma.auditLog.findMany({ where: { action: 'auth.login' } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ userId: user.id, entity: 'LoginAttempt' });
    });
  });

  describe('penguncian login (FR-AUTH-04)', () => {
    it('terkunci setelah 5 kali gagal, walau berikutnya memakai password benar', async () => {
      await createUser(prisma, { username: 'budi' });
      for (let i = 0; i < 5; i += 1) await login('budi', 'salah-salah-123').expect(401);

      const res = await login('budi', TEST_PASSWORD).expect(429);

      const { error } = res.body as ErrorBody;
      expect(error.code).toBe('LOGIN_LOCKED');
      expect(error.details?.retryAfterSeconds).toBeGreaterThan(0);
      expect(error.details?.retryAfterSeconds).toBeLessThanOrEqual(15 * 60);
    });

    it('4 kali gagal belum terkunci', async () => {
      await createUser(prisma, { username: 'budi' });
      for (let i = 0; i < 4; i += 1) await login('budi', 'salah-salah-123').expect(401);

      await login('budi', TEST_PASSWORD).expect(200);
    });

    it('terkunci per username: username lain dari IP yang sama tidak ikut terkunci', async () => {
      await createUser(prisma, { username: 'budi' });
      await createUser(prisma, { username: 'sari' });
      for (let i = 0; i < 5; i += 1) await login('budi', 'salah-salah-123').expect(401);

      await login('sari', TEST_PASSWORD).expect(200);
    });

    it('login berhasil mereset hitungan: 4 gagal, sukses, 4 gagal lagi tetap tidak terkunci', async () => {
      await createUser(prisma, { username: 'budi' });
      for (let i = 0; i < 4; i += 1) await login('budi', 'salah-salah-123').expect(401);
      await login('budi', TEST_PASSWORD).expect(200);
      for (let i = 0; i < 4; i += 1) await login('budi', 'salah-salah-123').expect(401);

      await login('budi', TEST_PASSWORD).expect(200);
    });

    it('percobaan yang ditolak karena terkunci tidak memperpanjang kunci', async () => {
      await createUser(prisma, { username: 'budi' });
      for (let i = 0; i < 5; i += 1) await login('budi', 'salah-salah-123').expect(401);
      await login('budi', TEST_PASSWORD).expect(429);
      await login('budi', TEST_PASSWORD).expect(429);

      expect(await prisma.auditLog.count({ where: { action: 'auth.login_failed' } })).toBe(5);
    });

    it('kunci terbuka otomatis setelah jendela 15 menit lewat', async () => {
      await createUser(prisma, { username: 'budi' });
      for (let i = 0; i < 5; i += 1) await login('budi', 'salah-salah-123').expect(401);
      const longAgo = new Date(Date.now() - 16 * 60 * 1000);
      await prisma.auditLog.updateMany({ data: { createdAt: longAgo } });

      await login('budi', TEST_PASSWORD).expect(200);
    });

    it('catatan percobaan memakai hash: tidak ada username atau password mentah di audit log', async () => {
      await createUser(prisma, { username: 'budi-rahasia' });
      await login('budi-rahasia', 'sandi-yang-salah-99').expect(401);
      await login('salah-ketik-sandi-asli-1', 'x').expect(401);

      const rows = await prisma.auditLog.findMany({ where: { action: 'auth.login_failed' } });
      const dump = JSON.stringify(rows);
      expect(rows).toHaveLength(2);
      expect(rows.every((row) => /^[0-9a-f]{64}$/.test(row.entityId ?? ''))).toBe(true);
      expect(dump).not.toContain('sandi-yang-salah-99');
      expect(dump).not.toContain('salah-ketik-sandi-asli-1');
      expect(dump).not.toContain('budi-rahasia');
    });
  });
});
