import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { hashToken } from '../src/modules/auth/token.utils';
import { PrismaService } from '../src/prisma/prisma.service';
import { bearer, createUser, loginAs, refreshCookieFrom } from './helpers/factories';
import { ErrorBody, authRequests, rawTokenOf, useE2eApp } from './helpers/e2e-app';

describe('Auth: refresh, logout, dan dokumentasi (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });
  const requests = (): ReturnType<typeof authRequests> => authRequests(app);
  const api = (): ReturnType<typeof request> => requests().api();
  const refresh = (cookie?: string): request.Test => requests().refresh(cookie);

  describe('POST /auth/refresh', () => {
    it('memberi access token baru dan merotasi cookie', async () => {
      await createUser(prisma, { username: 'budi' });
      const session = await loginAs(app, 'budi');

      const res = await refresh(session.cookie).expect(200);

      const newCookie = refreshCookieFrom(res.headers['set-cookie'] as unknown as string[]);
      expect(newCookie).not.toBe(session.cookie);
      const body = res.body as { data: { accessToken: string; expiresIn: number } };
      expect(body.data.expiresIn).toBe(900);
      await api()
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${body.data.accessToken}`)
        .expect(200);
    });

    it('token lama langsung tidak berlaku setelah dirotasi', async () => {
      await createUser(prisma, { username: 'budi' });
      const session = await loginAs(app, 'budi');
      await refresh(session.cookie).expect(200);

      const res = await refresh(session.cookie).expect(401);

      expect((res.body as ErrorBody).error.code).toBe('REFRESH_TOKEN_INVALID');
    });

    it('pemakaian ulang dalam jeda toleransi ditolak tetapi sesi baru tetap hidup (balapan dua tab)', async () => {
      await createUser(prisma, { username: 'budi' });
      const session = await loginAs(app, 'budi');
      const rotated = await refresh(session.cookie).expect(200);
      const newCookie = refreshCookieFrom(rotated.headers['set-cookie'] as unknown as string[]);

      await refresh(session.cookie).expect(401);

      await refresh(newCookie).expect(200);
    });

    it('pemakaian ulang token lama di luar jeda mencabut SEMUA sesi user dan dicatat', async () => {
      const user = await createUser(prisma, { username: 'budi' });
      const phone = await loginAs(app, 'budi');
      const laptop = await loginAs(app, 'budi');
      const rotated = await refresh(phone.cookie).expect(200);
      const phoneNewCookie = refreshCookieFrom(
        rotated.headers['set-cookie'] as unknown as string[],
      );
      await prisma.refreshToken.updateMany({
        where: { tokenHash: hashToken(rawTokenOf(phone.cookie)) },
        data: { revokedAt: new Date(Date.now() - 60_000) },
      });

      await refresh(phone.cookie).expect(401);

      await refresh(phoneNewCookie).expect(401);
      await refresh(laptop.cookie).expect(401);
      const reuse = await prisma.auditLog.findMany({
        where: { action: 'auth.refresh_reuse_detected' },
      });
      expect(reuse).toHaveLength(1);
      expect(reuse[0]).toMatchObject({ userId: user.id, entityId: user.id });
    });

    it('dua permintaan bersamaan dengan token yang sama: hanya satu yang berhasil', async () => {
      await createUser(prisma, { username: 'budi' });
      const session = await loginAs(app, 'budi');

      const results = await Promise.all([refresh(session.cookie), refresh(session.cookie)]);

      expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    });

    it.each([
      ['tanpa cookie', undefined],
      ['cookie asal-asalan', 'refresh_token=bukan-token-yang-dikenal'],
      ['cookie kosong', 'refresh_token='],
    ])('%s → 401 REFRESH_TOKEN_INVALID', async (_label, cookie) => {
      const res = await refresh(cookie).expect(401);

      expect((res.body as ErrorBody).error.code).toBe('REFRESH_TOKEN_INVALID');
    });

    it('token kedaluwarsa → 401', async () => {
      await createUser(prisma, { username: 'budi' });
      const session = await loginAs(app, 'budi');
      await prisma.refreshToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });

      await refresh(session.cookie).expect(401);
    });

    it('user yang sudah dinonaktifkan tidak bisa me-refresh', async () => {
      const user = await createUser(prisma, { username: 'budi' });
      const session = await loginAs(app, 'budi');
      await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });

      await refresh(session.cookie).expect(401);
    });
  });

  describe('POST /auth/logout', () => {
    it('mencabut refresh token, menghapus cookie, dan mencatat satu baris audit', async () => {
      await createUser(prisma, { username: 'budi' });
      const session = await loginAs(app, 'budi');

      const res = await api()
        .post('/api/v1/auth/logout')
        .set('Authorization', bearer(session))
        .set('Cookie', session.cookie)
        .expect(200);

      expect(res.body).toEqual({ data: null });
      expect((res.headers['set-cookie'] as unknown as string[])[0]).toMatch(/^refresh_token=;/);
      await refresh(session.cookie).expect(401);
      expect(await prisma.auditLog.count({ where: { action: 'auth.logout' } })).toBe(1);
    });

    it('logout satu perangkat tidak memutus perangkat lain', async () => {
      await createUser(prisma, { username: 'budi' });
      const phone = await loginAs(app, 'budi');
      const laptop = await loginAs(app, 'budi');

      await api()
        .post('/api/v1/auth/logout')
        .set('Authorization', bearer(phone))
        .set('Cookie', phone.cookie)
        .expect(200);

      await refresh(laptop.cookie).expect(200);
    });

    it('tidak bisa mencabut refresh token milik user lain', async () => {
      await createUser(prisma, { username: 'budi' });
      await createUser(prisma, { username: 'sari' });
      const budi = await loginAs(app, 'budi');
      const sari = await loginAs(app, 'sari');

      await api()
        .post('/api/v1/auth/logout')
        .set('Authorization', bearer(sari))
        .set('Cookie', budi.cookie)
        .expect(200);

      await refresh(budi.cookie).expect(200);
    });

    it('tanpa access token → 401', async () => {
      await api().post('/api/v1/auth/logout').expect(401);
    });
  });

  describe('dokumentasi Swagger', () => {
    it('memuat endpoint auth, skema respons bertipe, dan skema keamanan', async () => {
      const res = await api().get('/api/docs-json').expect(200);

      const doc = res.body as {
        paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
        components: { securitySchemes: Record<string, unknown>; schemas: Record<string, unknown> };
      };
      expect(Object.keys(doc.paths)).toEqual(
        expect.arrayContaining([
          '/api/v1/auth/login',
          '/api/v1/auth/refresh',
          '/api/v1/auth/logout',
          '/api/v1/auth/me',
        ]),
      );
      expect(doc.paths['/api/v1/auth/login']?.post?.responses['200']).toBeDefined();
      expect(Object.keys(doc.components.securitySchemes)).toEqual(
        expect.arrayContaining(['bearer', 'refresh_token']),
      );
      expect(JSON.stringify(doc.components.schemas)).toContain('accessToken');
    });
  });
});
