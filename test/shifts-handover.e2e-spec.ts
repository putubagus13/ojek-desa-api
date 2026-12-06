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
    endedAt: string | null;
    handoverNote: string | null;
    handoverReadAt: string | null;
    summary: { durationMinutes: number; forceEnded?: { by: string; reason: string } } | null;
    pendingHandover?: { shiftId: string; adminName: string; handoverNote: string } | null;
  };
}

describe('Shifts: serah terima dan tutup paksa (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const admin = (username: string, name = username): ReturnType<typeof createUserAndLogin> =>
    createUserAndLogin(app, prisma, { username, name, role: Role.ADMIN });
  const owner = (): ReturnType<typeof createUserAndLogin> =>
    createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });
  const start = (auth: string): request.Test =>
    api().post('/api/v1/shifts/start').set('Authorization', auth);
  const end = (auth: string, handoverNote = 'Catatan serah terima'): request.Test =>
    api().post('/api/v1/shifts/end').set('Authorization', auth).send({ handoverNote });
  const markRead = (auth: string, id: string): request.Test =>
    api().post(`/api/v1/shifts/${id}/handover/read`).set('Authorization', auth);
  const forceEnd = (auth: string, id: string, body: object): request.Test =>
    api().post(`/api/v1/shifts/${id}/force-end`).set('Authorization', auth).send(body);

  /** Admin pertama bertugas lalu mengakhiri shift dengan catatan; mengembalikan id shift-nya. */
  async function endedShiftBy(auth: string, note: string): Promise<string> {
    const started = await start(auth).expect(201);
    await end(auth, note).expect(200);
    return (started.body as ShiftBody).data.id;
  }

  describe('catatan serah terima (FR-SHF-04)', () => {
    it('admin berikutnya menerima catatan yang belum dibaca saat memulai shift', async () => {
      const budi = await admin('budi', 'Budi');
      const sari = await admin('sari', 'Sari');
      const shiftId = await endedShiftBy(budi.auth, 'Order terjadwal jam 7 belum dikonfirmasi');

      const res = await start(sari.auth).expect(201);

      expect((res.body as ShiftBody).data.pendingHandover).toMatchObject({
        shiftId,
        adminName: 'Budi',
        handoverNote: 'Order terjadwal jam 7 belum dikonfirmasi',
      });
    });

    it('catatan milik sendiri tidak dianggap tertunda ketika memulai shift lagi', async () => {
      const budi = await admin('budi');
      await endedShiftBy(budi.auth, 'Catatan saya sendiri');

      const res = await start(budi.auth).expect(201);

      expect((res.body as ShiftBody).data.pendingHandover).toBeNull();
    });

    it('setelah ditandai dibaca, catatan itu tidak muncul lagi untuk admin berikutnya', async () => {
      const budi = await admin('budi');
      const sari = await admin('sari');
      const dewi = await admin('dewi');
      const shiftId = await endedShiftBy(budi.auth, 'Dari Budi');
      await start(sari.auth).expect(201);
      await markRead(sari.auth, shiftId).expect(200);
      await end(sari.auth, 'Dari Sari').expect(200);

      const res = await start(dewi.auth).expect(201);

      expect((res.body as ShiftBody).data.pendingHandover).toMatchObject({
        handoverNote: 'Dari Sari',
      });
    });

    it('menandai dibaca: tercatat siapa dan kapan, dan aman diulang tanpa mengubah waktu baca', async () => {
      const budi = await admin('budi');
      const sari = await admin('sari');
      const shiftId = await endedShiftBy(budi.auth, 'Catatan');
      await start(sari.auth).expect(201);

      const first = await markRead(sari.auth, shiftId).expect(200);
      const second = await markRead(sari.auth, shiftId).expect(200);

      const readAt = (first.body as ShiftBody).data.handoverReadAt;
      expect(readAt).not.toBeNull();
      expect((second.body as ShiftBody).data.handoverReadAt).toBe(readAt);
      const rows = await prisma.auditLog.findMany({ where: { action: 'shift.handover_read' } });
      expect(rows[0]).toMatchObject({ userId: sari.user.id, entityId: shiftId });
    });

    it('wajib punya shift aktif: admin yang belum mulai ditolak 403 ACTIVE_SHIFT_REQUIRED', async () => {
      const budi = await admin('budi');
      const sari = await admin('sari');
      const shiftId = await endedShiftBy(budi.auth, 'Catatan');

      const res = await markRead(sari.auth, shiftId).expect(403);

      expect((res.body as ErrorBody).error.code).toBe('ACTIVE_SHIFT_REQUIRED');
      expect(
        (await prisma.adminShift.findUniqueOrThrow({ where: { id: shiftId } })).handoverReadAt,
      ).toBeNull();
    });

    it('tidak bisa menandai catatan milik sendiri → 409 HANDOVER_NOT_AVAILABLE', async () => {
      const budi = await admin('budi');
      const ownShift = await endedShiftBy(budi.auth, 'Catatan saya');
      await start(budi.auth).expect(201);

      const res = await markRead(budi.auth, ownShift).expect(409);

      expect((res.body as ErrorBody).error.code).toBe('HANDOVER_NOT_AVAILABLE');
    });

    it('tidak bisa menandai shift yang masih berjalan, atau yang tidak punya catatan', async () => {
      const budi = await admin('budi');
      const sari = await admin('sari');
      const ownerSession = await owner();
      const noNote = await start(budi.auth).expect(201);
      const noNoteId = (noNote.body as ShiftBody).data.id;
      await forceEnd(ownerSession.auth, noNoteId, { reason: 'lupa menutup shift' }).expect(200);
      const running = await start(sari.auth).expect(201);

      await markRead(sari.auth, (running.body as ShiftBody).data.id).expect(409);
      await markRead(sari.auth, noNoteId).expect(409);
    });

    it('shift tidak ada → 404 SHIFT_NOT_FOUND; OWNER dan COORDINATOR ditolak peran', async () => {
      const sari = await admin('sari');
      await start(sari.auth).expect(201);
      const ownerSession = await owner();
      const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });

      const missing = await markRead(sari.auth, 'tidak-ada').expect(404);
      await markRead(ownerSession.auth, 'x').expect(403);
      await markRead(coordinator.auth, 'x').expect(403);

      expect((missing.body as ErrorBody).error.code).toBe('SHIFT_NOT_FOUND');
    });
  });

  describe('tutup paksa oleh OWNER (FR-SHF-05)', () => {
    it('menutup shift yang tertinggal; alasan tercatat di audit dan ringkasan shift', async () => {
      const budi = await admin('budi');
      const ownerSession = await owner();
      const started = await start(budi.auth).expect(201);
      const shiftId = (started.body as ShiftBody).data.id;

      const res = await forceEnd(ownerSession.auth, shiftId, {
        reason: 'Admin lupa mengakhiri shift',
      }).expect(200);

      const { data } = res.body as ShiftBody;
      expect(data.endedAt).not.toBeNull();
      expect(data.summary?.forceEnded).toEqual({
        by: ownerSession.user.id,
        reason: 'Admin lupa mengakhiri shift',
      });
      const [audit] = await prisma.auditLog.findMany({ where: { action: 'shift.force_end' } });
      expect(audit).toMatchObject({
        userId: ownerSession.user.id,
        entityId: shiftId,
        reason: 'Admin lupa mengakhiri shift',
      });
    });

    it('catatan serah terima opsional ikut tersimpan dan bisa dibaca admin berikutnya', async () => {
      const budi = await admin('budi', 'Budi');
      const sari = await admin('sari');
      const ownerSession = await owner();
      const started = await start(budi.auth).expect(201);

      await forceEnd(ownerSession.auth, (started.body as ShiftBody).data.id, {
        reason: 'Admin tidak bisa dihubungi',
        handoverNote: 'Cek order tertunda di papan',
      }).expect(200);

      const res = await start(sari.auth).expect(201);
      expect((res.body as ShiftBody).data.pendingHandover).toMatchObject({
        adminName: 'Budi',
        handoverNote: 'Cek order tertunda di papan',
      });
    });

    it('setelah ditutup paksa, admin yang bersangkutan langsung kehilangan akses yang butuh shift', async () => {
      const budi = await admin('budi');
      const sari = await admin('sari');
      const ownerSession = await owner();
      const budiShift = await endedShiftBy(sari.auth, 'Catatan Sari');
      const started = await start(budi.auth).expect(201);
      await markRead(budi.auth, budiShift).expect(200);

      await forceEnd(ownerSession.auth, (started.body as ShiftBody).data.id, {
        reason: 'ditutup oleh pemilik',
      }).expect(200);

      const res = await markRead(budi.auth, budiShift).expect(403);
      expect((res.body as ErrorBody).error.code).toBe('ACTIVE_SHIFT_REQUIRED');
    });

    it.each([
      ['tanpa alasan', {}],
      ['alasan terlalu pendek', { reason: 'ok' }],
      ['alasan hanya spasi', { reason: '     ' }],
    ])('menolak %s → 400 dan shift tetap berjalan', async (_label, body) => {
      const budi = await admin('budi');
      const ownerSession = await owner();
      const started = await start(budi.auth).expect(201);

      await forceEnd(ownerSession.auth, (started.body as ShiftBody).data.id, body).expect(400);

      expect(await prisma.adminShift.count({ where: { endedAt: null } })).toBe(1);
    });

    it('shift yang sudah berakhir → 409 SHIFT_ALREADY_ENDED; id tidak ada → 404', async () => {
      const budi = await admin('budi');
      const ownerSession = await owner();
      const shiftId = await endedShiftBy(budi.auth, 'Selesai');

      const ended = await forceEnd(ownerSession.auth, shiftId, {
        reason: 'coba tutup lagi',
      }).expect(409);
      const missing = await forceEnd(ownerSession.auth, 'tidak-ada', {
        reason: 'coba tutup',
      }).expect(404);

      expect((ended.body as ErrorBody).error.code).toBe('SHIFT_ALREADY_ENDED');
      expect((missing.body as ErrorBody).error.code).toBe('SHIFT_NOT_FOUND');
    });

    it.each([Role.ADMIN, Role.COORDINATOR])('%s tidak boleh menutup paksa (403)', async (role) => {
      const budi = await admin('budi');
      const other = await createUserAndLogin(app, prisma, { role });
      const started = await start(budi.auth).expect(201);

      await forceEnd(other.auth, (started.body as ShiftBody).data.id, {
        reason: 'tidak berwenang',
      }).expect(403);

      expect(await prisma.adminShift.count({ where: { endedAt: null } })).toBe(1);
    });
  });

  describe('keterkaitan dengan manajemen user', () => {
    it('mengubah peran admin yang sedang bertugas ditolak (tidak akan bisa menutup shift-nya)', async () => {
      const budi = await admin('budi');
      const ownerSession = await owner();
      await start(budi.auth).expect(201);

      const res = await api()
        .patch(`/api/v1/users/${budi.user.id}`)
        .set('Authorization', ownerSession.auth)
        .send({ role: 'COORDINATOR' })
        .expect(409);

      expect((res.body as ErrorBody).error.code).toBe('USER_HAS_ACTIVE_SHIFT');
    });

    it('setelah shift ditutup paksa, admin itu bisa dinonaktifkan', async () => {
      const budi = await createUser(prisma, { username: 'budi' });
      const ownerSession = await owner();
      const shift = await prisma.adminShift.create({ data: { userId: budi.id } });
      const patchActive = (): request.Test =>
        api()
          .patch(`/api/v1/users/${budi.id}`)
          .set('Authorization', ownerSession.auth)
          .send({ isActive: false });

      await patchActive().expect(409);
      await forceEnd(ownerSession.auth, shift.id, { reason: 'perlu nonaktifkan akun' }).expect(200);

      await patchActive().expect(200);
    });
  });
});
