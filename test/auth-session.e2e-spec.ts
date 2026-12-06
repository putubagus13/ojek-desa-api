import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { bearer, createUser, loginAs } from './helpers/factories';
import { ErrorBody, authRequests, useE2eApp } from './helpers/e2e-app';

describe('Auth: token akses dan peran (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });
  const requests = (): ReturnType<typeof authRequests> => authRequests(app);
  const api = (): ReturnType<typeof request> => requests().api();

  describe('token akses dan guard global', () => {
    it('GET /auth/me tanpa token → 401 UNAUTHORIZED', async () => {
      const res = await api().get('/api/v1/auth/me').expect(401);

      expect((res.body as ErrorBody).error.code).toBe('UNAUTHORIZED');
    });

    it('GET /auth/me dengan token → profil dan izin', async () => {
      await createUser(prisma, { username: 'sari', role: Role.ADMIN, canManualDispatch: true });
      const session = await loginAs(app, 'sari');

      const res = await api()
        .get('/api/v1/auth/me')
        .set('Authorization', bearer(session))
        .expect(200);

      expect(res.body).toMatchObject({
        data: {
          user: { username: 'sari', role: 'ADMIN', canManualDispatch: true },
          permissions: { canManualDispatch: true },
        },
      });
    });

    it('COORDINATOR tidak mendapat izin dispatch manual walau flag-nya menyala', async () => {
      await createUser(prisma, {
        username: 'koor',
        role: Role.COORDINATOR,
        canManualDispatch: true,
      });
      const session = await loginAs(app, 'koor');

      const res = await api().get('/api/v1/auth/me').set('Authorization', bearer(session));

      expect((res.body as { data: { permissions: object } }).data.permissions).toEqual({
        canManualDispatch: false,
      });
    });

    it.each(['bukan-jwt', 'a.b.c', ''])('token rusak "%s" → 401', async (token) => {
      await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`).expect(401);
    });

    it('token kedaluwarsa → 401', async () => {
      const user = await createUser(prisma);
      const expired = await app.get(JwtService).signAsync({ sub: user.id }, { expiresIn: -10 });

      await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${expired}`).expect(401);
    });

    it('token ditandatangani kunci lain → 401', async () => {
      const user = await createUser(prisma);
      const forged = await new JwtService({
        secret: 'kunci-palsu-kunci-palsu-kunci-palsu-1',
      }).signAsync({
        sub: user.id,
      });

      await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${forged}`).expect(401);
    });

    it('token dengan alg "none" (tanpa tanda tangan) → 401', async () => {
      const user = await createUser(prisma);
      const encode = (value: object): string =>
        Buffer.from(JSON.stringify(value)).toString('base64url');
      const unsigned = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ sub: user.id })}.`;

      await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${unsigned}`).expect(401);
    });

    it('akun yang dinonaktifkan langsung ditolak walau access token belum kedaluwarsa', async () => {
      const user = await createUser(prisma, { username: 'budi' });
      const session = await loginAs(app, 'budi');
      await api().get('/api/v1/auth/me').set('Authorization', bearer(session)).expect(200);

      await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });

      await api().get('/api/v1/auth/me').set('Authorization', bearer(session)).expect(401);
    });

    it('perubahan peran langsung berlaku tanpa login ulang', async () => {
      const user = await createUser(prisma, { username: 'budi', role: Role.OWNER });
      const session = await loginAs(app, 'budi');
      await api()
        .get('/api/v1/probe-roles/owner')
        .set('Authorization', bearer(session))
        .expect(200);

      await prisma.user.update({ where: { id: user.id }, data: { role: Role.ADMIN } });

      await api()
        .get('/api/v1/probe-roles/owner')
        .set('Authorization', bearer(session))
        .expect(403);
    });

    it('/health tetap publik tanpa token', async () => {
      await api().get('/health').expect(200);
    });
  });

  describe('guard peran', () => {
    it('ADMIN ditolak di endpoint OWNER dengan 403 FORBIDDEN_ROLE', async () => {
      await createUser(prisma, { username: 'admin1', role: Role.ADMIN });
      const session = await loginAs(app, 'admin1');

      const res = await api()
        .get('/api/v1/probe-roles/owner')
        .set('Authorization', bearer(session))
        .expect(403);

      expect((res.body as ErrorBody).error.code).toBe('FORBIDDEN_ROLE');
    });

    it('OWNER dan ADMIN boleh di endpoint yang mencantumkan keduanya, COORDINATOR tidak', async () => {
      for (const [username, role, status] of [
        ['own', Role.OWNER, 200],
        ['adm', Role.ADMIN, 200],
        ['koo', Role.COORDINATOR, 403],
      ] as const) {
        await createUser(prisma, { username, role });
        const session = await loginAs(app, username);

        await api()
          .get('/api/v1/probe-roles/admin')
          .set('Authorization', bearer(session))
          .expect(status);
      }
    });

    it('endpoint yang lupa mendeklarasikan akses ditolak untuk OWNER sekalipun (fail-closed)', async () => {
      await createUser(prisma, { username: 'own', role: Role.OWNER });
      const session = await loginAs(app, 'own');

      await api()
        .get('/api/v1/probe-roles/undeclared')
        .set('Authorization', bearer(session))
        .expect(403);
    });

    it('tanpa token, endpoint terlindungi memberi 401 (bukan 403)', async () => {
      await api().get('/api/v1/probe-roles/owner').expect(401);
      await api().get('/api/v1/probe-roles/undeclared').expect(401);
    });
  });
});
