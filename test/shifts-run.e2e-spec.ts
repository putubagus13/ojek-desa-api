import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createUser, createUserAndLogin } from './helpers/factories';

interface ShiftBody {
  data: {
    id: string;
    userId: string;
    adminName: string;
    startedAt: string;
    endedAt: string | null;
    handoverNote: string | null;
    summary: { durationMinutes: number } | null;
    pendingHandover?: unknown;
  } | null;
}
interface ListBody {
  data: { id: string; userId: string; endedAt: string | null }[];
  meta: { total: number };
}

describe('Shifts: mulai, akhiri, dan lihat (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const admin = (username: string, name = username): ReturnType<typeof createUserAndLogin> =>
    createUserAndLogin(app, prisma, { username, name, role: Role.ADMIN });
  const start = (auth: string): request.Test =>
    api().post('/api/v1/shifts/start').set('Authorization', auth);
  const end = (auth: string, body: object = { handoverNote: 'Semua beres' }): request.Test =>
    api().post('/api/v1/shifts/end').set('Authorization', auth).send(body);

  describe('POST /shifts/start', () => {
    it('ADMIN memulai shift: 201, tercatat di audit, tanpa catatan serah terima tertunda', async () => {
      const { auth, user } = await admin('budi', 'Budi');

      const res = await start(auth).expect(201);

      const { data } = res.body as ShiftBody;
      expect(data).toMatchObject({
        userId: user.id,
        adminName: 'Budi',
        endedAt: null,
        handoverNote: null,
        lateMinutes: 0,
        summary: null,
        pendingHandover: null,
      });
      const rows = await prisma.auditLog.findMany({ where: { action: 'shift.start' } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ userId: user.id, entity: 'AdminShift', entityId: data?.id });
    });

    it('hanya satu shift aktif: admin lain ditolak dengan 409 yang menyebut siapa yang bertugas', async () => {
      const first = await admin('budi', 'Budi');
      const second = await admin('sari', 'Sari');
      await start(first.auth).expect(201);

      const res = await start(second.auth).expect(409);

      const { error } = res.body as ErrorBody & { error: { details?: { adminName?: string } } };
      expect(error.code).toBe('SHIFT_ALREADY_ACTIVE');
      expect(error.message).toContain('Budi');
      expect(error.details).toMatchObject({ adminName: 'Budi' });
    });

    it('admin yang sama tidak bisa memulai dua kali', async () => {
      const { auth } = await admin('budi');
      await start(auth).expect(201);

      await start(auth).expect(409);

      expect(await prisma.adminShift.count()).toBe(1);
    });

    it('dua admin menekan "mulai" bersamaan: tepat satu yang berhasil (dijamin database)', async () => {
      const [a, b] = await Promise.all([admin('budi'), admin('sari')]);

      const results = await Promise.all([start(a.auth), start(b.auth)]);

      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await prisma.adminShift.count({ where: { endedAt: null } })).toBe(1);
    });

    it.each([Role.OWNER, Role.COORDINATOR])('%s ditolak (403), tanpa login 401', async (role) => {
      const { auth } = await createUserAndLogin(app, prisma, { role });

      await start(auth).expect(403);
      await api().post('/api/v1/shifts/start').expect(401);
    });
  });

  describe('POST /shifts/end', () => {
    it('mengakhiri shift sendiri: menyimpan catatan serah terima dan ringkasan durasi', async () => {
      const { auth } = await admin('budi');
      const started = await start(auth).expect(201);
      const shiftId = (started.body as ShiftBody).data?.id ?? '';
      await prisma.adminShift.update({
        where: { id: shiftId },
        data: { startedAt: new Date(Date.now() - 90 * 60_000) },
      });

      const res = await end(auth, { handoverNote: 'Ada 2 order terjadwal besok' }).expect(200);

      const { data } = res.body as ShiftBody;
      expect(data?.endedAt).not.toBeNull();
      expect(data?.handoverNote).toBe('Ada 2 order terjadwal besok');
      expect(data?.summary?.durationMinutes).toBeGreaterThanOrEqual(90);
      expect(data?.summary?.durationMinutes).toBeLessThanOrEqual(91);
      expect(
        await prisma.auditLog.count({ where: { action: 'shift.end', entityId: shiftId } }),
      ).toBe(1);
    });

    it.each([
      ['tanpa catatan', {}],
      ['catatan kosong', { handoverNote: '' }],
      ['catatan hanya spasi', { handoverNote: '   ' }],
      ['catatan terlalu panjang', { handoverNote: 'x'.repeat(2001) }],
    ])('menolak %s dengan 400 dan shift tetap berjalan', async (_label, body) => {
      const { auth } = await admin('budi');
      await start(auth).expect(201);

      await end(auth, body).expect(400);

      expect(await prisma.adminShift.count({ where: { endedAt: null } })).toBe(1);
    });

    it('tanpa shift aktif → 409 NO_ACTIVE_SHIFT', async () => {
      const { auth } = await admin('budi');

      const res = await end(auth).expect(409);

      expect((res.body as ErrorBody).error.code).toBe('NO_ACTIVE_SHIFT');
    });

    it('admin tidak bisa mengakhiri shift milik admin lain', async () => {
      const holder = await admin('budi');
      const other = await admin('sari');
      await start(holder.auth).expect(201);

      await end(other.auth).expect(409);

      expect(await prisma.adminShift.count({ where: { endedAt: null } })).toBe(1);
    });

    it('setelah shift berakhir, admin lain bisa memulai', async () => {
      const first = await admin('budi');
      const second = await admin('sari');
      await start(first.auth).expect(201);
      await end(first.auth).expect(200);

      await start(second.auth).expect(201);
    });
  });

  describe('GET /shifts/current dan /auth/me', () => {
    it('null saat tidak ada yang bertugas, dan terisi saat ada (semua peran boleh melihat)', async () => {
      const budi = await admin('budi', 'Budi');
      const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });
      const owner = await createUserAndLogin(app, prisma, { role: Role.OWNER });

      const before = await api()
        .get('/api/v1/shifts/current')
        .set('Authorization', coordinator.auth)
        .expect(200);
      await start(budi.auth).expect(201);
      const after = await api()
        .get('/api/v1/shifts/current')
        .set('Authorization', owner.auth)
        .expect(200);

      expect(before.body).toEqual({ data: null });
      expect((after.body as ShiftBody).data).toMatchObject({ adminName: 'Budi', endedAt: null });
      await api().get('/api/v1/shifts/current').expect(401);
    });

    it('/auth/me hanya menampilkan shift milik user itu sendiri', async () => {
      const budi = await admin('budi');
      const sari = await admin('sari');
      await start(budi.auth).expect(201);

      const mine = await api().get('/api/v1/auth/me').set('Authorization', budi.auth).expect(200);
      const others = await api().get('/api/v1/auth/me').set('Authorization', sari.auth).expect(200);

      expect(
        (mine.body as { data: { activeShift: { userId: string } } }).data.activeShift.userId,
      ).toBe(budi.user.id);
      expect((others.body as { data: { activeShift: unknown } }).data.activeShift).toBeNull();
    });
  });

  describe('GET /shifts (riwayat)', () => {
    async function seedHistory(): Promise<{ budiId: string; sariId: string }> {
      const budi = await createUser(prisma, { username: 'budi', name: 'Budi' });
      const sari = await createUser(prisma, { username: 'sari', name: 'Sari' });
      const hour = 60 * 60_000;
      const now = Date.now();
      await prisma.adminShift.createMany({
        data: [
          {
            userId: budi.id,
            startedAt: new Date(now - 30 * hour),
            endedAt: new Date(now - 26 * hour),
          },
          {
            userId: sari.id,
            startedAt: new Date(now - 20 * hour),
            endedAt: new Date(now - 16 * hour),
          },
          { userId: budi.id, startedAt: new Date(now - 2 * hour), endedAt: null },
        ],
      });
      return { budiId: budi.id, sariId: sari.id };
    }

    it('terbaru lebih dulu, dengan paginasi', async () => {
      const { auth } = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });
      await seedHistory();

      const res = await api()
        .get('/api/v1/shifts?pageSize=2')
        .set('Authorization', auth)
        .expect(200);

      const body = res.body as ListBody;
      expect(body.meta.total).toBe(3);
      expect(body.data).toHaveLength(2);
      expect(body.data[0]?.endedAt).toBeNull();
    });

    it.each([
      ['status=active', 1],
      ['status=ended', 2],
    ])('filter %s → %i shift', async (query, expected) => {
      const { auth } = await createUserAndLogin(app, prisma, { role: Role.OWNER });
      await seedHistory();

      const res = await api().get(`/api/v1/shifts?${query}`).set('Authorization', auth).expect(200);

      expect((res.body as ListBody).meta.total).toBe(expected);
    });

    it('filter admin dan rentang waktu mulai', async () => {
      const { auth } = await createUserAndLogin(app, prisma, { role: Role.OWNER });
      const { budiId } = await seedHistory();
      const from = new Date(Date.now() - 24 * 60 * 60_000).toISOString();

      const byAdmin = await api()
        .get(`/api/v1/shifts?userId=${budiId}`)
        .set('Authorization', auth)
        .expect(200);
      const byTime = await api()
        .get(`/api/v1/shifts?from=${from}`)
        .set('Authorization', auth)
        .expect(200);

      expect((byAdmin.body as ListBody).meta.total).toBe(2);
      expect((byTime.body as ListBody).meta.total).toBe(2);
    });

    it.each(['status=selesai', 'from=kemarin', 'page=0'])(
      'query tidak valid "%s" → 400',
      async (query) => {
        const { auth } = await createUserAndLogin(app, prisma, { role: Role.OWNER });

        await api().get(`/api/v1/shifts?${query}`).set('Authorization', auth).expect(400);
      },
    );
  });
});
