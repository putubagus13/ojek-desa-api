import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin } from './helpers/factories';
import {
  OrderBody,
  OrderFixture,
  orderBody as body,
  postOrder,
  setupOrderFixture,
} from './helpers/order-fixtures';
import { httpServer } from './helpers/create-test-app';

describe('Buat order (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const post = (auth: string, payload: object): request.Test => postOrder(app, auth, payload);
  const setup = (meters = 5_000): Promise<OrderFixture> => setupOrderFixture(app, prisma, meters);
  const api = (): ReturnType<typeof request> => request(httpServer(app));

  it('membuat order antar patokan: tarif dan jarak dari data master, status NEW, nomor #001', async () => {
    const { auth, a, b, zoneId } = await setup(5_000);

    const res = await post(auth, body(a, b, { note: 'Jemput di depan' })).expect(201);

    const { data } = res.body as OrderBody;
    expect(data).toMatchObject({
      dailyNumber: 1,
      status: 'NEW',
      service: 'OJEK',
      distanceMeters: 5_000,
      fare: 15_000,
      isOutOfZone: false,
      prepayRequired: false,
      locked: false,
      scheduledAt: null,
      pickup: { landmarkId: a, text: 'Patokan 1', zoneId },
      drop: { landmarkId: b, text: 'Patokan 2' },
      customer: { phone: '6281234567890', name: 'Sari Dewi' },
    });
    expect(data.code).toMatch(/^\d{6}-001$/);
  });

  it('mencatat event pertama (NEW, oleh admin yang membuat) dan audit tanpa nomor utuh maupun alamat', async () => {
    const { auth, a, zoneId } = await setup();
    const res = await post(auth, {
      service: 'OJEK',
      customer: { phone: '0812-3456-7890' },
      pickup: { text: 'Jl. Mawar 5, rumah cat hijau', zoneId },
      drop: { landmarkId: a },
      distanceMeters: 3_000,
    }).expect(201);
    const { id } = (res.body as OrderBody).data;

    const events = await prisma.orderEvent.findMany({ where: { orderId: id } });
    const audit = JSON.stringify(
      await prisma.auditLog.findMany({ where: { action: 'order.create' } }),
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ fromStatus: null, toStatus: 'NEW', actorType: 'ADMIN' });
    expect(audit).toContain('order.create');
    expect(audit).not.toContain('6281234567890');
    expect(audit).not.toContain('Mawar');
  });

  describe('nomor harian (FR-ORD-02)', () => {
    it('berurutan 1, 2, 3 dan kode unik global', async () => {
      const { auth, a, b } = await setup();

      const numbers: number[] = [];
      for (let i = 0; i < 3; i += 1) {
        numbers.push(
          ((await post(auth, body(a, b)).expect(201)).body as OrderBody).data.dailyNumber,
        );
      }

      expect(numbers).toEqual([1, 2, 3]);
      expect(new Set((await prisma.order.findMany()).map((o) => o.code)).size).toBe(3);
    });

    it('20 order dibuat bersamaan: nomor 1–20 tanpa duplikat dan tanpa error', async () => {
      const { auth, a, b } = await setup();

      const results = await Promise.all(Array.from({ length: 20 }, () => post(auth, body(a, b))));

      expect(results.map((r) => r.status)).toEqual(Array(20).fill(201));
      const numbers = (await prisma.order.findMany({ select: { dailyNumber: true } }))
        .map((o) => o.dailyNumber)
        .sort((x, y) => x - y);
      expect(numbers).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    });

    it('mulai lagi dari 001 pada hari berikutnya', async () => {
      const { auth, a, b } = await setup();
      await post(auth, body(a, b)).expect(201);
      await post(auth, body(a, b)).expect(201);
      // seolah dibuat di hari lain: dateKey dan code (unik) ikut bergeser
      for (const order of await prisma.order.findMany()) {
        await prisma.order.update({
          where: { id: order.id },
          data: { dateKey: '200101', code: `200101-00${order.dailyNumber}` },
        });
      }

      const res = await post(auth, body(a, b)).expect(201);

      expect((res.body as OrderBody).data.dailyNumber).toBe(1);
    });
  });

  describe('customer otomatis (FR-CUS-02)', () => {
    it('customer baru dibuat; nomor yang sama dengan format berbeda memakai customer yang sama', async () => {
      const { auth, a, b } = await setup();

      await post(auth, body(a, b, { customer: { phone: '0812-3456-7890', name: 'Sari' } })).expect(
        201,
      );
      await post(auth, body(a, b, { customer: { phone: '+62 812 3456 7890' } })).expect(201);

      expect(await prisma.customer.count()).toBe(1);
      expect(await prisma.order.count()).toBe(2);
    });

    it('nama yang dikirim hanya mengisi customer yang belum bernama, tidak menimpa', async () => {
      const { auth, a, b } = await setup();
      await post(auth, body(a, b, { customer: { phone: '081234567890' } })).expect(201);
      await post(auth, body(a, b, { customer: { phone: '081234567890', name: 'Sari' } })).expect(
        201,
      );
      await post(
        auth,
        body(a, b, { customer: { phone: '081234567890', name: 'Orang Lain' } }),
      ).expect(201);

      expect((await prisma.customer.findFirstOrThrow()).name).toBe('Sari');
    });

    it('nomor tidak valid → 400 dan tidak ada order maupun customer', async () => {
      const { auth, a, b } = await setup();

      await post(auth, body(a, b, { customer: { phone: '021-5551234' } })).expect(400);

      expect(await prisma.order.count()).toBe(0);
      expect(await prisma.customer.count()).toBe(0);
    });
  });

  describe('tarif', () => {
    it('jarak di atas batas zona ditandai luar zona dengan tarif tabel', async () => {
      const { auth, a, b } = await setup(15_000);

      const res = await post(auth, body(a, b)).expect(201);

      expect((res.body as OrderBody).data).toMatchObject({ fare: 56_500, isOutOfZone: true });
    });

    it('tarif adalah snapshot: mengubah pengaturan sesudahnya tidak mengubah order yang sudah dibuat', async () => {
      const { auth, a, b } = await setup(5_000);
      const id = ((await post(auth, body(a, b)).expect(201)).body as OrderBody).data.id;
      const owner = await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });
      await api()
        .put('/api/v1/settings')
        .set('Authorization', owner.auth)
        .send({ values: { 'tariff.kmFares': Array.from({ length: 30 }, () => 99_000) } })
        .expect(200);

      const res = await api().get(`/api/v1/orders/${id}`).set('Authorization', auth).expect(200);

      expect((res.body as OrderBody).data.fare).toBe(15_000);
    });
  });

  describe('akses', () => {
    it('ADMIN tanpa shift ditolak 403 ACTIVE_SHIFT_REQUIRED; OWNER tidak terikat shift', async () => {
      const { a, b } = await setup();
      const offShift = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
      const owner = await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });

      const denied = await post(offShift.auth, body(a, b)).expect(403);
      await post(owner.auth, body(a, b)).expect(201);

      expect((denied.body as ErrorBody).error.code).toBe('ACTIVE_SHIFT_REQUIRED');
    });

    it('COORDINATOR ditolak; tanpa login 401', async () => {
      const { a, b } = await setup();
      const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });

      await post(coordinator.auth, body(a, b)).expect(403);
      await api().post('/api/v1/orders').send(body(a, b)).expect(401);
    });
  });
});
