import { INestApplication } from '@nestjs/common';
import { OrderStatus, Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin } from './helpers/factories';
import {
  OrderBody,
  OrderFixture,
  createOrderViaApi,
  setupOrderFixture,
} from './helpers/order-fixtures';

const FREE_ROUTE_DISTANCE = 9_000;
const SENTINEL_FARE = 99_000;

describe('PATCH /orders/:id (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const patch = (auth: string, id: string, body: object): request.Test =>
    request(httpServer(app)).patch(`/api/v1/orders/${id}`).set('Authorization', auth).send(body);
  const post = (auth: string, path: string): request.Test =>
    request(httpServer(app)).post(path).set('Authorization', auth);
  const setStatus = (id: string, status: OrderStatus): Promise<unknown> =>
    prisma.order.update({ where: { id }, data: { status } });
  const row = (id: string): ReturnType<typeof prisma.order.findUniqueOrThrow> =>
    prisma.order.findUniqueOrThrow({ where: { id } });
  const lastEvent = async (
    orderId: string,
  ): Promise<{ fromStatus: string | null; toStatus: string; note: string | null } | undefined> =>
    (await prisma.orderEvent.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' } })).at(
      -1,
    );
  const eventCount = (orderId: string): Promise<number> =>
    prisma.orderEvent.count({ where: { orderId } });
  const codeOf = (res: request.Response): string => (res.body as ErrorBody).error.code;
  const freeRoute = (fx: OrderFixture): object => ({
    pickup: { text: 'Warung Bu Ani', zoneId: fx.zoneId },
    drop: { text: 'Pelabuhan Labuhan Maringgai' },
    distanceMeters: FREE_ROUTE_DISTANCE,
  });

  describe('perubahan yang berhasil', () => {
    it('catatan saja: status dan tarif tetap, riwayat mencatat bagian yang berubah', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);

      const res = await patch(fx.auth, order.id, { note: 'Lewat gang belakang' }).expect(200);

      expect((res.body as OrderBody).data).toMatchObject({ status: 'NEW', fare: order.fare });
      expect(await lastEvent(order.id)).toMatchObject({
        fromStatus: 'NEW',
        toStatus: 'NEW',
        note: 'Order diubah (catatan)',
      });
    });

    it('catatan dapat dihapus dengan null', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx, { note: 'Awal' });

      await patch(fx.auth, order.id, { note: null }).expect(200);

      expect((await row(order.id)).note).toBeNull();
    });

    it('tanpa perubahan nyata: tidak ada riwayat baru', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx, { note: 'Sama' });

      await patch(fx.auth, order.id, { note: 'Sama' }).expect(200);

      expect(await eventCount(order.id)).toBe(1);
    });

    it('rute titik bebas: teks, zona, jarak, dan tarif dihitung ulang', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);

      const res = await patch(fx.auth, order.id, freeRoute(fx)).expect(200);

      const body = (res.body as OrderBody).data;
      expect(body.distanceMeters).toBe(FREE_ROUTE_DISTANCE);
      expect(body.fare).toBeGreaterThan(order.fare);
      expect(body.pickup).toMatchObject({
        landmarkId: null,
        text: 'Warung Bu Ani',
        zoneId: fx.zoneId,
      });
      expect(body.drop).toMatchObject({ landmarkId: null, text: 'Pelabuhan Labuhan Maringgai' });
      expect((await lastEvent(order.id))?.note).toBe('Order diubah (jemput, tujuan, jarak, tarif)');
    });

    it('kembali ke dua patokan: jarak diambil dari tabel jarak', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx, freeRoute(fx));

      const res = await patch(fx.auth, order.id, {
        pickup: { landmarkId: fx.a },
        drop: { landmarkId: fx.b },
      }).expect(200);

      expect((res.body as OrderBody).data).toMatchObject({ distanceMeters: 5_000, fare: 15_000 });
    });

    it('tarif adalah snapshot: ubah catatan tidak menghitung ulang, ubah jarak menghitung ulang', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);
      await prisma.order.update({ where: { id: order.id }, data: { fare: SENTINEL_FARE } });

      await patch(fx.auth, order.id, { note: 'x' }).expect(200);
      expect((await row(order.id)).fare).toBe(SENTINEL_FARE);

      await patch(fx.auth, order.id, freeRoute(fx)).expect(200);
      expect((await row(order.id)).fare).not.toBe(SENTINEL_FARE);
    });

    it('jadwal dapat diisi lalu dihapus', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);
      const scheduledAt = new Date(Date.now() + 3 * 3_600_000).toISOString();

      const set = await patch(fx.auth, order.id, { scheduledAt }).expect(200);
      const cleared = await patch(fx.auth, order.id, { scheduledAt: null }).expect(200);

      expect((set.body as OrderBody).data.scheduledAt).toBe(scheduledAt);
      expect((cleared.body as OrderBody).data.scheduledAt).toBeNull();
    });

    it('berpindah layanan dari TITIP menghapus perkiraan belanja dan kewajiban transfer', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx, { service: 'TITIP', estPurchase: 150_000 });

      const res = await patch(fx.auth, order.id, { service: 'OJEK' }).expect(200);

      expect((res.body as OrderBody).data).toMatchObject({
        service: 'OJEK',
        prepayRequired: false,
        locked: false,
      });
      expect((await row(order.id)).estPurchase).toBeNull();
    });
  });

  describe('konfirmasi ulang', () => {
    const confirmed = async (fx: OrderFixture, extra: object = {}): Promise<OrderBody['data']> => {
      const order = await createOrderViaApi(app, fx, extra);
      await post(fx.auth, `/api/v1/orders/${order.id}/confirm`).expect(200);
      return order;
    };

    it('order CONFIRMED yang rute/tarifnya berubah kembali ke NEW dengan catatan di riwayat', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await confirmed(fx);

      const res = await patch(fx.auth, order.id, freeRoute(fx)).expect(200);

      expect((res.body as OrderBody).data.status).toBe('NEW');
      expect(await lastEvent(order.id)).toMatchObject({ fromStatus: 'CONFIRMED', toStatus: 'NEW' });
      expect((await lastEvent(order.id))?.note).toContain('perlu konfirmasi ulang');
    });

    it('order CONFIRMED yang hanya berubah catatan tetap CONFIRMED', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await confirmed(fx);

      const res = await patch(fx.auth, order.id, { note: 'Bawa kantong' }).expect(200);

      expect((res.body as OrderBody).data.status).toBe('CONFIRMED');
    });

    it('order CONFIRMED yang berubah menjadi terkunci kembali ke NEW', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await confirmed(fx, { service: 'TITIP', estPurchase: 50_000 });

      const res = await patch(fx.auth, order.id, { estPurchase: 150_000 }).expect(200);

      expect((res.body as OrderBody).data).toMatchObject({ status: 'NEW', locked: true });
      await post(fx.auth, `/api/v1/orders/${order.id}/confirm`).expect(409);
    });

    it('perkiraan belanja berubah: centang "transfer diterima" di-reset, tetap wajib transfer', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx, { service: 'TITIP', estPurchase: 150_000 });
      await post(fx.auth, `/api/v1/orders/${order.id}/mark-prepaid`).expect(200);

      const res = await patch(fx.auth, order.id, { estPurchase: 250_000 }).expect(200);

      expect((res.body as OrderBody).data).toMatchObject({
        prepayRequired: true,
        prepaidConfirmed: false,
        locked: true,
      });
    });

    it('perubahan lain tidak me-reset "transfer diterima"', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx, { service: 'TITIP', estPurchase: 150_000 });
      await post(fx.auth, `/api/v1/orders/${order.id}/mark-prepaid`).expect(200);

      const res = await patch(fx.auth, order.id, { note: 'x' }).expect(200);

      expect((res.body as OrderBody).data).toMatchObject({ prepaidConfirmed: true, locked: false });
    });
  });

  describe('penolakan', () => {
    it.each(['WAITING_DRIVER', 'ASSIGNED', 'ON_TRIP', 'COMPLETED', 'CANCELLED'] as const)(
      'order berstatus %s → 409 ORDER_NOT_EDITABLE dan tidak berubah',
      async (status) => {
        const fx = await setupOrderFixture(app, prisma);
        const order = await createOrderViaApi(app, fx);
        await setStatus(order.id, status);

        const res = await patch(fx.auth, order.id, { note: 'x' }).expect(409);

        expect(codeOf(res)).toBe('ORDER_NOT_EDITABLE');
        expect((await row(order.id)).note).toBeNull();
      },
    );

    it.each([
      ['badan kosong', {}],
      ['jemput tanpa tujuan', { pickup: { landmarkId: 'x' } }],
      ['jarak tanpa rute', { distanceMeters: 1_000 }],
      [
        'dua patokan dengan jarak manual',
        { pickup: { landmarkId: 'a' }, drop: { landmarkId: 'b' }, distanceMeters: 1 },
      ],
      ['titik bebas tanpa jarak', { pickup: { text: 't', zoneId: 'z' }, drop: { text: 't' } }],
      ['field tak dikenal (customer)', { customer: { phone: '081200000000' } }],
      ['layanan belum didukung', { service: 'MAKAN' }],
      ['catatan kosong', { note: '   ' }],
      ['estPurchase negatif', { estPurchase: -1 }],
    ])('%s → 400', async (_label, body) => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);

      await patch(fx.auth, order.id, body).expect(400);

      expect(await eventCount(order.id)).toBe(1);
    });

    it('estPurchase pada layanan selain TITIP → 400 VALIDATION_ERROR', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);

      const res = await patch(fx.auth, order.id, { estPurchase: 10_000 }).expect(400);

      expect(codeOf(res)).toBe('VALIDATION_ERROR');
    });

    it('jadwal di masa lalu → 400 SCHEDULE_INVALID', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);

      const res = await patch(fx.auth, order.id, {
        scheduledAt: new Date(Date.now() - 60_000).toISOString(),
      }).expect(400);

      expect(codeOf(res)).toBe('SCHEDULE_INVALID');
    });

    it('zona jemput tidak ada → 400 ORDER_ZONE_INVALID dan order tidak berubah', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);

      const res = await patch(fx.auth, order.id, {
        pickup: { text: 'x', zoneId: 'tidak-ada' },
        drop: { text: 'y' },
        distanceMeters: 1_000,
      }).expect(400);

      expect(codeOf(res)).toBe('ORDER_ZONE_INVALID');
      expect((await row(order.id)).distanceMeters).toBe(5_000);
    });

    it('order tidak ada → 404; ADMIN di luar shift 403; COORDINATOR 403; tanpa login 401', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);
      const offShift = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
      const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });

      expect(codeOf(await patch(fx.auth, 'tidak-ada', { note: 'x' }).expect(404))).toBe(
        'ORDER_NOT_FOUND',
      );
      expect(codeOf(await patch(offShift.auth, order.id, { note: 'x' }).expect(403))).toBe(
        'ACTIVE_SHIFT_REQUIRED',
      );
      await patch(coordinator.auth, order.id, { note: 'x' }).expect(403);
      await request(httpServer(app))
        .patch(`/api/v1/orders/${order.id}`)
        .send({ note: 'x' })
        .expect(401);
    });
  });
});
