import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import {
  OTHER_PIN,
  PIN,
  createKeyAdmin,
  createKeyOwner,
  elevate,
  elevationTokenOf,
  putOwnPin,
} from './helpers/dispatch-key';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { TEST_PASSWORD, createAdminOnShift, createUserAndLogin } from './helpers/factories';
import { Listener, connectListener, listenOnRandomPort } from './helpers/realtime-client';

describe('Kunci Dispatch: PIN, elevasi, dan penguncian (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let baseUrl: string;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });
  beforeAll(async () => {
    baseUrl = await listenOnRandomPort(app);
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const codeOf = (res: request.Response): string => (res.body as ErrorBody).error.code;
  const detailsOf = (res: request.Response): Record<string, number> =>
    ((res.body as ErrorBody).error as unknown as { details: Record<string, number> }).details;
  const row = (id: string): ReturnType<typeof prisma.user.findUniqueOrThrow> =>
    prisma.user.findUniqueOrThrow({ where: { id } });

  describe('PUT /auth/dispatch-key (PIN sendiri)', () => {
    it('mengatur PIN dengan password: hanya hash yang tersimpan, /auth/me menandai "set", PIN tidak masuk audit', async () => {
      const admin = await createAdminOnShift(app, prisma, { canManualDispatch: true });

      await putOwnPin(app, admin.auth, PIN).expect(200);

      const stored = await row(admin.user.id);
      expect(stored.dispatchKeyHash).toMatch(/^\$argon2id\$/);
      expect(stored.dispatchKeyHash).not.toContain(PIN);
      const me = await api().get('/api/v1/auth/me').set('Authorization', admin.auth).expect(200);
      expect((me.body as { data: { dispatchKey: unknown } }).data.dispatchKey).toEqual({
        set: true,
        lockedUntil: null,
      });
      const audit = JSON.stringify(
        await prisma.auditLog.findMany({ where: { action: 'auth.dispatch_key_set' } }),
      );
      expect(audit).toContain('[REDACTED]');
      expect(audit).not.toContain(PIN);
    });

    it('password salah → 403 INVALID_CREDENTIALS dan PIN tidak berubah', async () => {
      const admin = await createAdminOnShift(app, prisma, { canManualDispatch: true });

      const res = await putOwnPin(app, admin.auth, PIN, 'salah-salah-salah').expect(403);

      expect(codeOf(res)).toBe('INVALID_CREDENTIALS');
      expect((await row(admin.user.id)).dispatchKeyHash).toBeNull();
    });

    it.each(['123456', '111111', '000000', '654321', '121212', '123123'])(
      'PIN sepele %s → 400 DISPATCH_KEY_WEAK',
      async (weak) => {
        const admin = await createAdminOnShift(app, prisma, { canManualDispatch: true });

        expect(codeOf(await putOwnPin(app, admin.auth, weak).expect(400))).toBe(
          'DISPATCH_KEY_WEAK',
        );
      },
    );

    it.each(['12345', '1234567', 'abcdef', '12 456', ''])(
      'format %j → 400 VALIDATION_ERROR',
      async (bad) => {
        const admin = await createAdminOnShift(app, prisma, { canManualDispatch: true });

        expect(codeOf(await putOwnPin(app, admin.auth, bad).expect(400))).toBe('VALIDATION_ERROR');
      },
    );

    it('ADMIN tanpa izin dispatch manual → 403 DISPATCH_KEY_NOT_ALLOWED; COORDINATOR 403; tanpa login 401', async () => {
      const plain = await createAdminOnShift(app, prisma);
      const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });

      expect(codeOf(await putOwnPin(app, plain.auth, PIN).expect(403))).toBe(
        'DISPATCH_KEY_NOT_ALLOWED',
      );
      await putOwnPin(app, coordinator.auth, PIN).expect(403);
      await api()
        .put('/api/v1/auth/dispatch-key')
        .send({ password: TEST_PASSWORD, newPin: PIN })
        .expect(401);
    });

    it('mengganti PIN mengubah hash (garam acak) sehingga elevation token lama mati', async () => {
      const admin = await createKeyAdmin(app, prisma);
      const token = await elevationTokenOf(app, admin);
      const before = (await row(admin.user.id)).dispatchKeyHash;

      await putOwnPin(app, admin.auth, OTHER_PIN).expect(200);

      expect((await row(admin.user.id)).dispatchKeyHash).not.toBe(before);
      expect(typeof token).toBe('string');
    });
  });

  describe('PUT /users/:id/dispatch-key (OWNER mengatur atau mereset)', () => {
    it('OWNER mengatur PIN ADMIN berizin dan menghapus kunci terkunci beserta hitungan salah', async () => {
      const owner = await createUserAndLogin(app, prisma, { role: Role.OWNER });
      const admin = await createKeyAdmin(app, prisma);
      await prisma.user.update({
        where: { id: admin.user.id },
        data: { dispatchKeyFailCount: 3, dispatchKeyLockedUntil: new Date(Date.now() + 600_000) },
      });

      await api()
        .put(`/api/v1/users/${admin.user.id}/dispatch-key`)
        .set('Authorization', owner.auth)
        .send({ pin: OTHER_PIN })
        .expect(200);

      expect(await row(admin.user.id)).toMatchObject({
        dispatchKeyFailCount: 0,
        dispatchKeyLockedUntil: null,
      });
      await elevate(app, admin.auth, OTHER_PIN).expect(200);
      await elevate(app, admin.auth, PIN).expect(403);
    });

    it('target tanpa izin → 403; user tidak ada → 404; PIN sepele → 400; bukan OWNER → 403; PIN tidak masuk audit', async () => {
      const owner = await createUserAndLogin(app, prisma, { role: Role.OWNER });
      const plain = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
      const admin = await createAdminOnShift(app, prisma, { canManualDispatch: true });
      const put = (id: string, pin: string, auth = owner.auth): request.Test =>
        api().put(`/api/v1/users/${id}/dispatch-key`).set('Authorization', auth).send({ pin });

      expect(codeOf(await put(plain.user.id, PIN).expect(403))).toBe('DISPATCH_KEY_NOT_ALLOWED');
      expect(codeOf(await put('tidak-ada', PIN).expect(404))).toBe('USER_NOT_FOUND');
      expect(codeOf(await put(admin.user.id, '123456').expect(400))).toBe('DISPATCH_KEY_WEAK');
      await put(admin.user.id, PIN, admin.auth).expect(403);
      await put(admin.user.id, PIN).expect(200);
      expect(
        JSON.stringify(
          await prisma.auditLog.findMany({ where: { action: 'user.dispatch_key_reset' } }),
        ),
      ).not.toContain(PIN);
    });
  });

  describe('POST /auth/elevate', () => {
    it('PIN benar → token dengan masa berlaku sesuai auth.elevationMinutes (10 menit)', async () => {
      const admin = await createKeyAdmin(app, prisma);

      const res = await elevate(app, admin.auth, PIN).expect(200);

      const data = (res.body as { data: { elevationToken: string; expiresAt: string } }).data;
      const minutes = (new Date(data.expiresAt).getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(9.8);
      expect(minutes).toBeLessThanOrEqual(10);
      expect(data.elevationToken.split('.')).toHaveLength(3);
    });

    it('masa berlaku mengikuti pengaturan', async () => {
      const owner = await createKeyOwner(app, prisma);
      await api()
        .put('/api/v1/settings')
        .set('Authorization', owner.auth)
        .send({ values: { 'auth.elevationMinutes': 2 } })
        .expect(200);

      const res = await elevate(app, owner.auth, PIN).expect(200);

      const minutes =
        (new Date((res.body as { data: { expiresAt: string } }).data.expiresAt).getTime() -
          Date.now()) /
        60_000;
      expect(minutes).toBeLessThanOrEqual(2);
      expect(minutes).toBeGreaterThan(1.8);
    });

    it('PIN salah: 403 dengan sisa percobaan yang menurun; kelima kalinya mengunci 15 menit (429)', async () => {
      const admin = await createKeyAdmin(app, prisma);

      const left: number[] = [];
      for (let i = 0; i < 4; i += 1)
        left.push(
          detailsOf(await elevate(app, admin.auth, OTHER_PIN).expect(403)).attemptsLeft ?? -1,
        );
      const locked = await elevate(app, admin.auth, OTHER_PIN).expect(429);

      expect(left).toEqual([4, 3, 2, 1]);
      expect(codeOf(locked)).toBe('DISPATCH_KEY_LOCKED');
      expect(detailsOf(locked).retryAfterSeconds).toBeGreaterThan(890);
      expect(detailsOf(locked).retryAfterSeconds).toBeLessThanOrEqual(900);
      expect(await row(admin.user.id)).toMatchObject({ dispatchKeyFailCount: 0 });
    });

    it('selama terkunci PIN yang benar pun ditolak dan tidak menambah hitungan; setelah lewat, bisa lagi', async () => {
      const admin = await createKeyAdmin(app, prisma);
      for (let i = 0; i < 5; i += 1) await elevate(app, admin.auth, OTHER_PIN);

      const during = await elevate(app, admin.auth, PIN).expect(429);
      await prisma.user.update({
        where: { id: admin.user.id },
        data: { dispatchKeyLockedUntil: new Date(Date.now() - 1000) },
      });
      await elevate(app, admin.auth, PIN).expect(200);

      expect(codeOf(during)).toBe('DISPATCH_KEY_LOCKED');
      expect(await row(admin.user.id)).toMatchObject({
        dispatchKeyFailCount: 0,
        dispatchKeyLockedUntil: null,
      });
    });

    it('setelah kunci terbuka pemilik mendapat lima kesempatan lagi, bukan satu', async () => {
      const admin = await createKeyAdmin(app, prisma);
      for (let i = 0; i < 5; i += 1) await elevate(app, admin.auth, OTHER_PIN);
      await prisma.user.update({
        where: { id: admin.user.id },
        data: { dispatchKeyLockedUntil: new Date(Date.now() - 1000) },
      });

      const first = await elevate(app, admin.auth, OTHER_PIN).expect(403);

      expect(detailsOf(first).attemptsLeft).toBe(4);
    });

    it('PIN benar di tengah kegagalan mengulang hitungan', async () => {
      const admin = await createKeyAdmin(app, prisma);
      for (let i = 0; i < 3; i += 1) await elevate(app, admin.auth, OTHER_PIN).expect(403);

      await elevate(app, admin.auth, PIN).expect(200);

      expect((await row(admin.user.id)).dispatchKeyFailCount).toBe(0);
      expect(detailsOf(await elevate(app, admin.auth, OTHER_PIN).expect(403)).attemptsLeft).toBe(4);
    });

    it('sepuluh percobaan salah serentak: tepat satu penguncian, empat kegagalan tercatat, sisanya ditolak tanpa menghitung', async () => {
      const admin = await createKeyAdmin(app, prisma);

      const results = await Promise.all(
        Array.from({ length: 10 }, () => elevate(app, admin.auth, OTHER_PIN)),
      );

      expect(results.filter((r) => r.status === 403)).toHaveLength(4);
      expect(results.filter((r) => r.status === 429)).toHaveLength(6);
      expect(
        await prisma.auditLog.count({
          where: { action: 'auth.dispatch_key_failed', userId: admin.user.id },
        }),
      ).toBe(4);
      expect(
        await prisma.auditLog.count({
          where: { action: 'auth.dispatch_key_locked', userId: admin.user.id },
        }),
      ).toBe(1);
    });

    it('kegagalan dan penguncian tercatat di audit tanpa PIN', async () => {
      const admin = await createKeyAdmin(app, prisma);
      for (let i = 0; i < 5; i += 1) await elevate(app, admin.auth, OTHER_PIN);

      const logs = JSON.stringify(
        await prisma.auditLog.findMany({ where: { userId: admin.user.id } }),
      );

      expect(logs).toContain('auth.dispatch_key_locked');
      expect(logs).not.toContain(OTHER_PIN);
      expect(logs).not.toContain(PIN);
    });

    it('OWNER menerima auth.dispatch_key_locked saat kunci terkunci; ADMIN dan COORDINATOR tidak', async () => {
      const owner = await createKeyOwner(app, prisma);
      const other = await createAdminOnShift(app, prisma, { canManualDispatch: true });
      const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });
      const listeners: Listener[] = [];
      try {
        const asOwner = await connectListener(baseUrl, owner.auth.replace('Bearer ', ''));
        const asAdmin = await connectListener(baseUrl, other.auth.replace('Bearer ', ''));
        const asCoordinator = await connectListener(
          baseUrl,
          coordinator.auth.replace('Bearer ', ''),
        );
        listeners.push(asOwner, asAdmin, asCoordinator);
        await putOwnPin(app, other.auth, PIN).expect(200);

        for (let i = 0; i < 5; i += 1) await elevate(app, other.auth, OTHER_PIN);
        await asOwner.waitUntil((e) => e.name === 'auth.dispatch_key_locked');
        await new Promise((resolve) => setTimeout(resolve, 150));

        expect(
          asOwner.events.find((e) => e.name === 'auth.dispatch_key_locked')?.payload,
        ).toMatchObject({
          userId: other.user.id,
          username: other.user.username,
        });
        expect(asAdmin.names()).not.toContain('auth.dispatch_key_locked');
        expect(asCoordinator.names()).not.toContain('auth.dispatch_key_locked');
      } finally {
        listeners.forEach((l) => l.socket.close());
      }
    });

    it('PIN belum diatur → 409; ADMIN di luar shift → 403; tanpa izin → 403; COORDINATOR → 403', async () => {
      const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });
      const noPin = await createAdminOnShift(app, prisma, { canManualDispatch: true });
      expect(codeOf(await elevate(app, noPin.auth, PIN).expect(409))).toBe('DISPATCH_KEY_NOT_SET');

      await putOwnPin(app, noPin.auth, PIN).expect(200);
      await api()
        .post('/api/v1/shifts/end')
        .set('Authorization', noPin.auth)
        .send({ handoverNote: 'selesai' })
        .expect(200);
      expect(codeOf(await elevate(app, noPin.auth, PIN).expect(403))).toBe('ACTIVE_SHIFT_REQUIRED');

      const plain = await createAdminOnShift(app, prisma);
      expect(codeOf(await elevate(app, plain.auth, PIN).expect(403))).toBe(
        'DISPATCH_KEY_NOT_ALLOWED',
      );
      await elevate(app, coordinator.auth, PIN).expect(403);
      await api().post('/api/v1/auth/elevate').send({ pin: PIN }).expect(401);
    });

    it.each(['12345', '1234567', 'abcdef', ''])('format PIN %j → 400', async (bad) => {
      const admin = await createKeyAdmin(app, prisma);

      await elevate(app, admin.auth, bad).expect(400);
    });
  });
});
