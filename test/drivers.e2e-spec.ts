import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import {
  createAdminOnShift,
  createDriver,
  createUserAndLogin,
  createZone,
} from './helpers/factories';

interface DriverBody {
  data: {
    id: string;
    name: string;
    phone: string;
    plate: string;
    accountStatus: string;
    workStatus: string;
    linked: boolean;
    photoUrl: string | null;
    zone: { code: string } | null;
  };
}

const VALID = {
  name: 'Made Sudira',
  phone: '0812-3456-7001',
  vehicle: 'Honda Beat',
  plate: 'dk1234ab',
};

describe('Driver (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const api = (): ReturnType<typeof request> => request(httpServer(app));
  const owner = async (): Promise<string> =>
    (await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER })).auth;
  const codeOf = (res: request.Response): string => (res.body as ErrorBody).error.code;
  const create = (auth: string, body: object = VALID): request.Test =>
    api().post('/api/v1/drivers').set('Authorization', auth).send(body);
  const post = (auth: string, path: string): request.Test =>
    api().post(path).set('Authorization', auth);

  describe('POST /drivers', () => {
    it('membuat driver PENDING_ACTIVATION dengan nomor dan plat yang diseragamkan', async () => {
      const res = await create(await owner()).expect(201);

      expect((res.body as DriverBody).data).toMatchObject({
        name: 'Made Sudira',
        phone: '6281234567001',
        plate: 'DK 1234 AB',
        accountStatus: 'PENDING_ACTIVATION',
        workStatus: 'OFF',
        linked: false,
        photoUrl: null,
        zone: null,
      });
    });

    it('nomor yang sama (format berbeda) → 409 DRIVER_PHONE_TAKEN', async () => {
      const auth = await owner();
      await create(auth).expect(201);

      const res = await create(auth, { ...VALID, phone: '+62 812 3456 7001' }).expect(409);

      expect(codeOf(res)).toBe('DRIVER_PHONE_TAKEN');
    });

    it.each([
      ['nama kosong', { ...VALID, name: '  ' }],
      ['nomor bukan seluler', { ...VALID, phone: '12345' }],
      ['plat tidak valid', { ...VALID, plate: 'ABCDE' }],
      ['kendaraan kosong', { ...VALID, vehicle: '' }],
      ['field tak dikenal', { ...VALID, accountStatus: 'ACTIVE' }],
    ])('%s → 400', async (_label, body) => {
      await create(await owner(), body).expect(400);

      expect(await prisma.driver.count()).toBe(0);
    });

    it('hanya OWNER: ADMIN dan COORDINATOR 403, tanpa login 401', async () => {
      const admin = await createAdminOnShift(app, prisma);
      const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });

      await create(admin.auth).expect(403);
      await create(coordinator.auth).expect(403);
      await api().post('/api/v1/drivers').send(VALID).expect(401);
    });

    it('tercatat di audit log tanpa nomor lengkap', async () => {
      await create(await owner()).expect(201);

      const row = await prisma.auditLog.findFirstOrThrow({ where: { action: 'driver.create' } });

      expect(JSON.stringify(row.data)).not.toContain('6281234567001');
      expect(JSON.stringify(row.data)).not.toContain('3456-7001');
    });
  });

  describe('GET /drivers', () => {
    it('daftar, pencarian nama/nomor/plat, dan filter status; ADMIN boleh, COORDINATOR tidak', async () => {
      await createDriver(prisma, {
        name: 'Made Sudira',
        phone: '6281234567001',
        plate: 'DK 1234 AB',
      });
      await createDriver(prisma, { name: 'Wayan Arta', accountStatus: 'ACTIVE' });
      const admin = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
      const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });
      const total = async (query: string): Promise<number> =>
        (
          (await api().get(`/api/v1/drivers?${query}`).set('Authorization', admin.auth).expect(200))
            .body as { meta: { total: number } }
        ).meta.total;

      expect(await total('')).toBe(2);
      expect(await total('q=made')).toBe(1);
      expect(await total('q=0812-3456-7001')).toBe(1);
      expect(await total('q=1234')).toBe(1);
      expect(await total('accountStatus=ACTIVE')).toBe(1);
      expect(await total('workStatus=BUSY')).toBe(0);
      await api().get('/api/v1/drivers').set('Authorization', coordinator.auth).expect(403);
    });

    it('detail; id tidak ada → 404 DRIVER_NOT_FOUND', async () => {
      const auth = await owner();
      const driver = await createDriver(prisma);

      await api().get(`/api/v1/drivers/${driver.id}`).set('Authorization', auth).expect(200);
      const res = await api()
        .get('/api/v1/drivers/tidak-ada')
        .set('Authorization', auth)
        .expect(404);

      expect(codeOf(res)).toBe('DRIVER_NOT_FOUND');
    });

    it('respons tidak pernah memuat id Telegram atau hash kode aktivasi', async () => {
      const auth = await owner();
      const driver = await createDriver(prisma, {
        telegramUserId: 123456789n,
        activationCodeHash: 'a'.repeat(64),
        accountStatus: 'LINKED',
      });

      const res = await api()
        .get(`/api/v1/drivers/${driver.id}`)
        .set('Authorization', auth)
        .expect(200);

      expect(JSON.stringify(res.body)).not.toMatch(
        /123456789|aaaaaaaa|telegramUserId|activationCodeHash/,
      );
      expect((res.body as DriverBody).data.linked).toBe(true);
    });
  });

  describe('PATCH /drivers/:id', () => {
    it('mengubah sebagian data dan menormalisasi', async () => {
      const auth = await owner();
      const driver = await createDriver(prisma);

      const res = await api()
        .patch(`/api/v1/drivers/${driver.id}`)
        .set('Authorization', auth)
        .send({ plate: 'b 12 cd', vehicle: 'Yamaha NMAX' })
        .expect(200);

      expect((res.body as DriverBody).data).toMatchObject({ plate: 'B 12 CD' });
    });

    it('nomor milik driver lain → 409; badan kosong → 400; id tidak ada → 404', async () => {
      const auth = await owner();
      const a = await createDriver(prisma);
      const b = await createDriver(prisma);

      const taken = await api()
        .patch(`/api/v1/drivers/${b.id}`)
        .set('Authorization', auth)
        .send({ phone: a.phone })
        .expect(409);
      await api().patch(`/api/v1/drivers/${b.id}`).set('Authorization', auth).send({}).expect(400);
      await api()
        .patch('/api/v1/drivers/tidak-ada')
        .set('Authorization', auth)
        .send({ name: 'x' })
        .expect(404);

      expect(codeOf(taken)).toBe('DRIVER_PHONE_TAKEN');
    });
  });

  describe('activate dan suspend', () => {
    it('LINKED → ACTIVE; memanggil ulang idempoten', async () => {
      const auth = await owner();
      const driver = await createDriver(prisma, { accountStatus: 'LINKED', telegramUserId: 1n });

      const res = await post(auth, `/api/v1/drivers/${driver.id}/activate`).expect(200);
      await post(auth, `/api/v1/drivers/${driver.id}/activate`).expect(200);

      expect((res.body as DriverBody).data.accountStatus).toBe('ACTIVE');
    });

    it('driver yang belum menaut Telegram → 409 DRIVER_NOT_LINKED', async () => {
      const driver = await createDriver(prisma);

      const res = await post(await owner(), `/api/v1/drivers/${driver.id}/activate`).expect(409);

      expect(codeOf(res)).toBe('DRIVER_NOT_LINKED');
      expect(
        (await prisma.driver.findUniqueOrThrow({ where: { id: driver.id } })).accountStatus,
      ).toBe('PENDING_ACTIVATION');
    });

    it('suspend driver READY: otomatis OFF tanpa zona; lalu bisa diaktifkan kembali', async () => {
      const auth = await owner();
      const zone = await createZone(prisma);
      const driver = await createDriver(prisma, {
        accountStatus: 'ACTIVE',
        telegramUserId: 1n,
        workStatus: 'READY',
        zoneId: zone.id,
        readySince: new Date(),
      });

      const res = await post(auth, `/api/v1/drivers/${driver.id}/suspend`).expect(200);
      const row = await prisma.driver.findUniqueOrThrow({ where: { id: driver.id } });
      await post(auth, `/api/v1/drivers/${driver.id}/activate`).expect(200);

      expect((res.body as DriverBody).data).toMatchObject({
        accountStatus: 'SUSPENDED',
        workStatus: 'OFF',
        zone: null,
      });
      expect(row).toMatchObject({ zoneId: null, readySince: null });
    });

    it('suspend driver BUSY → 409 DRIVER_BUSY dan tidak berubah', async () => {
      const zone = await createZone(prisma);
      const driver = await createDriver(prisma, {
        accountStatus: 'ACTIVE',
        telegramUserId: 1n,
        workStatus: 'BUSY',
        zoneId: zone.id,
      });

      const res = await post(await owner(), `/api/v1/drivers/${driver.id}/suspend`).expect(409);

      expect(codeOf(res)).toBe('DRIVER_BUSY');
      expect(
        (await prisma.driver.findUniqueOrThrow({ where: { id: driver.id } })).accountStatus,
      ).toBe('ACTIVE');
    });

    it.each(['activate', 'suspend'])('%s: id tidak ada → 404; ADMIN → 403', async (action) => {
      const admin = await createAdminOnShift(app, prisma);
      const driver = await createDriver(prisma, { accountStatus: 'ACTIVE', telegramUserId: 1n });

      await post(await owner(), `/api/v1/drivers/tidak-ada/${action}`).expect(404);
      await post(admin.auth, `/api/v1/drivers/${driver.id}/${action}`).expect(403);
    });
  });

  describe('data master yang dipakai driver', () => {
    it('zona tempat driver sedang READY tidak bisa dihapus → 409 ZONE_IN_USE dengan driverCount', async () => {
      const auth = await owner();
      const zone = await createZone(prisma);
      await createDriver(prisma, {
        accountStatus: 'ACTIVE',
        telegramUserId: 1n,
        workStatus: 'READY',
        zoneId: zone.id,
        readySince: new Date(),
      });

      const res = await api()
        .delete(`/api/v1/zones/${zone.id}`)
        .set('Authorization', auth)
        .expect(409);

      expect((res.body as ErrorBody).error).toMatchObject({
        code: 'ZONE_IN_USE',
        details: { driverCount: 1 },
      });
    });
  });
});
