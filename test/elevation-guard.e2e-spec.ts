import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import {
  OTHER_PIN,
  KeyUser,
  createKeyAdmin,
  createKeyOwner,
  elevate,
  elevatedAction,
  elevationTokenOf,
  putOwnPin,
  signElevation,
} from './helpers/dispatch-key';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin } from './helpers/factories';

describe('ElevationGuard: aksi yang butuh Kunci Dispatch (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const codeOf = (res: request.Response): string => (res.body as ErrorBody).error.code;
  const jtiOf = (token: string): string =>
    (JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()) as { jti: string })
      .jti;

  describe('token yang sah', () => {
    it('diterima berulang kali selama berlaku; audit ditandai elevated dengan id elevation dan alasan', async () => {
      const admin = await createKeyAdmin(app, prisma);
      const token = await elevationTokenOf(app, admin);

      await elevatedAction(app, admin.auth, token, { reason: 'HP driver mati' }).expect(201);
      await elevatedAction(app, admin.auth, token).expect(201);

      const rows = await prisma.auditLog.findMany({
        where: { action: 'probe.elevated' },
        orderBy: { createdAt: 'asc' },
      });
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        elevated: true,
        reason: 'HP driver mati',
        userId: admin.user.id,
      });
      expect(rows[0]?.data).toMatchObject({ elevationId: jtiOf(token) });
    });

    it('OWNER juga bisa memakainya', async () => {
      const owner = await createKeyOwner(app, prisma);

      await elevatedAction(app, owner.auth, await elevationTokenOf(app, owner)).expect(201);
    });

    it('aksi biasa (tanpa elevation) tidak ditandai elevated', async () => {
      const owner = await createKeyOwner(app, prisma);
      await api()
        .put('/api/v1/settings')
        .set('Authorization', owner.auth)
        .send({ values: { 'auth.elevationMinutes': 5 } })
        .expect(200);

      const row = await prisma.auditLog.findFirstOrThrow({ where: { action: 'settings.update' } });

      expect(row.elevated).toBe(false);
    });
  });

  describe('token yang ditolak', () => {
    it('tanpa header → 403 ELEVATION_REQUIRED; header kosong atau sampah → ELEVATION_INVALID', async () => {
      const admin = await createKeyAdmin(app, prisma);

      expect(codeOf(await elevatedAction(app, admin.auth).expect(403))).toBe('ELEVATION_REQUIRED');
      expect(codeOf(await elevatedAction(app, admin.auth, '').expect(403))).toBe(
        'ELEVATION_REQUIRED',
      );
      expect(codeOf(await elevatedAction(app, admin.auth, 'bukan-jwt').expect(403))).toBe(
        'ELEVATION_INVALID',
      );
    });

    it('kedaluwarsa → 403 ELEVATION_EXPIRED (klien diminta memasukkan PIN lagi)', async () => {
      const admin = await createKeyAdmin(app, prisma);
      const expired = await signElevation(app, prisma, admin.user.id, { expiresIn: -10 });

      expect(codeOf(await elevatedAction(app, admin.auth, expired).expect(403))).toBe(
        'ELEVATION_EXPIRED',
      );
    });

    it('access token tidak bisa dipakai sebagai elevation token, dan elevation token tidak bisa dipakai sebagai access token', async () => {
      const admin = await createKeyAdmin(app, prisma);
      const elevation = await elevationTokenOf(app, admin);

      expect(
        codeOf(
          await elevatedAction(app, admin.auth, admin.auth.replace('Bearer ', '')).expect(403),
        ),
      ).toBe('ELEVATION_INVALID');
      await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${elevation}`).expect(401);
    });

    it('ditandatangani kunci lain, algoritma lain (HS512), scope lain, sidik jari PIN salah, atau alg none → ELEVATION_INVALID', async () => {
      const admin = await createKeyAdmin(app, prisma);
      const forged = [
        await signElevation(app, prisma, admin.user.id, { secret: 'k'.repeat(40) }),
        await signElevation(app, prisma, admin.user.id, { scope: 'admin:all' }),
        await signElevation(app, prisma, admin.user.id, { algorithm: 'HS512' }),
        await signElevation(app, prisma, admin.user.id, { kf: '0'.repeat(16) }),
        `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(`{"sub":"${admin.user.id}","scope":"dispatch:manual","jti":"x","kf":"${'0'.repeat(16)}"}`).toString('base64url')}.`,
      ];

      for (const token of forged) {
        expect(codeOf(await elevatedAction(app, admin.auth, token).expect(403))).toBe(
          'ELEVATION_INVALID',
        );
      }
    });

    it('token milik user lain tidak berlaku untukku', async () => {
      const first = await createKeyOwner(app, prisma);
      const second = await createKeyAdmin(app, prisma);

      const stolen = await elevationTokenOf(app, first);

      expect(codeOf(await elevatedAction(app, second.auth, stolen).expect(403))).toBe(
        'ELEVATION_INVALID',
      );
    });

    it('tanpa login → 401 walau elevation token ada', async () => {
      const admin = await createKeyAdmin(app, prisma);
      const token = await elevationTokenOf(app, admin);

      await api()
        .post('/api/v1/probe-elevated')
        .set('X-Elevation-Token', token)
        .send({})
        .expect(401);
    });
  });

  describe('token gugur otomatis', () => {
    const live = async (): Promise<{ admin: KeyUser; token: string }> => {
      const admin = await createKeyAdmin(app, prisma);
      const token = await elevationTokenOf(app, admin);
      await elevatedAction(app, admin.auth, token).expect(201);
      return { admin, token };
    };

    it('PIN diganti pemiliknya → token lama ELEVATION_INVALID, token baru dari PIN baru berlaku', async () => {
      const { admin, token } = await live();

      await putOwnPin(app, admin.auth, OTHER_PIN).expect(200);

      expect(codeOf(await elevatedAction(app, admin.auth, token).expect(403))).toBe(
        'ELEVATION_INVALID',
      );
      await elevatedAction(app, admin.auth, await elevationTokenOf(app, admin, OTHER_PIN)).expect(
        201,
      );
    });

    it('PIN direset OWNER → token lama gugur', async () => {
      const { admin, token } = await live();
      const owner = await createUserAndLogin(app, prisma, { role: Role.OWNER });

      await api()
        .put(`/api/v1/users/${admin.user.id}/dispatch-key`)
        .set('Authorization', owner.auth)
        .send({ pin: OTHER_PIN })
        .expect(200);

      expect(codeOf(await elevatedAction(app, admin.auth, token).expect(403))).toBe(
        'ELEVATION_INVALID',
      );
    });

    it('izin dispatch manual dicabut → 403 DISPATCH_KEY_NOT_ALLOWED', async () => {
      const { admin, token } = await live();
      await prisma.user.update({
        where: { id: admin.user.id },
        data: { canManualDispatch: false },
      });

      expect(codeOf(await elevatedAction(app, admin.auth, token).expect(403))).toBe(
        'DISPATCH_KEY_NOT_ALLOWED',
      );
    });

    it('akun dinonaktifkan → 401', async () => {
      const { admin, token } = await live();
      await prisma.user.update({ where: { id: admin.user.id }, data: { isActive: false } });

      await elevatedAction(app, admin.auth, token).expect(401);
    });

    it('shift ADMIN berakhir → 403 ACTIVE_SHIFT_REQUIRED walau token masih berlaku', async () => {
      const { admin, token } = await live();
      await api()
        .post('/api/v1/shifts/end')
        .set('Authorization', admin.auth)
        .send({ handoverNote: 'selesai' })
        .expect(200);

      expect(codeOf(await elevatedAction(app, admin.auth, token).expect(403))).toBe(
        'ACTIVE_SHIFT_REQUIRED',
      );
    });

    it('kunci terkunci oleh percobaan PIN salah → 429 DISPATCH_KEY_LOCKED untuk token yang sudah terbit', async () => {
      const { admin, token } = await live();
      for (let i = 0; i < 5; i += 1) await elevate(app, admin.auth, OTHER_PIN);

      expect(codeOf(await elevatedAction(app, admin.auth, token).expect(429))).toBe(
        'DISPATCH_KEY_LOCKED',
      );
    });
  });
});
