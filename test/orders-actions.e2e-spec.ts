import { INestApplication } from '@nestjs/common';
import { OrderStatus, Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createAdminOnShift, createUserAndLogin } from './helpers/factories';
import {
  OrderBody,
  OrderFixture,
  createOrderViaApi,
  setupOrderFixture,
} from './helpers/order-fixtures';

describe('Order: konfirmasi, transfer diterima, dan pembatalan (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const post = (auth: string, path: string, body?: object): request.Test =>
    request(httpServer(app)).post(path).set('Authorization', auth).send(body);
  const setStatus = (id: string, status: OrderStatus): Promise<unknown> =>
    prisma.order.update({ where: { id }, data: { status } });
  const eventsOf = (
    orderId: string,
  ): Promise<
    { fromStatus: string | null; toStatus: string; note: string | null; actorType: string }[]
  > => prisma.orderEvent.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' } });
  const codeOf = (res: request.Response): string => (res.body as ErrorBody).error.code;

  const titipLocked = (fx: OrderFixture): Promise<OrderBody['data']> =>
    createOrderViaApi(app, fx, { service: 'TITIP', estPurchase: 150_000 });

  describe('POST /orders/:id/confirm', () => {
    it('NEW → CONFIRMED, mencatat event oleh admin dan memperbarui statusChangedAt', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);

      const res = await post(fx.auth, `/api/v1/orders/${order.id}/confirm`).expect(200);

      const body = res.body as OrderBody;
      expect(body.data.status).toBe('CONFIRMED');
      expect(new Date(body.data.statusChangedAt).getTime()).toBeGreaterThanOrEqual(
        new Date(order.statusChangedAt).getTime(),
      );
      expect((await eventsOf(order.id)).at(-1)).toMatchObject({
        fromStatus: 'NEW',
        toStatus: 'CONFIRMED',
        actorType: 'ADMIN',
      });
    });

    it('order yang sudah dikonfirmasi tidak bisa dikonfirmasi lagi → 409 ORDER_STATUS_INVALID', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);
      await post(fx.auth, `/api/v1/orders/${order.id}/confirm`).expect(200);

      const res = await post(fx.auth, `/api/v1/orders/${order.id}/confirm`).expect(409);

      expect(codeOf(res)).toBe('ORDER_STATUS_INVALID');
      expect(await eventsOf(order.id)).toHaveLength(2);
    });

    it('order terkunci menunggu transfer → 409 PREPAY_REQUIRED, status tidak berubah (FR-ORD-05)', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await titipLocked(fx);
      expect(order.locked).toBe(true);

      const res = await post(fx.auth, `/api/v1/orders/${order.id}/confirm`).expect(409);

      expect(codeOf(res)).toBe('PREPAY_REQUIRED');
      expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
        'NEW',
      );
    });

    it('dua konfirmasi serentak: satu berhasil, satu 409, dan hanya satu event', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);

      const results = await Promise.all([
        post(fx.auth, `/api/v1/orders/${order.id}/confirm`),
        post(fx.auth, `/api/v1/orders/${order.id}/confirm`),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect((await eventsOf(order.id)).filter((e) => e.toStatus === 'CONFIRMED')).toHaveLength(1);
    });
  });

  describe('POST /orders/:id/mark-prepaid', () => {
    it('membuka kunci sehingga order bisa dikonfirmasi, dan tercatat di riwayat', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await titipLocked(fx);

      const res = await post(fx.auth, `/api/v1/orders/${order.id}/mark-prepaid`).expect(200);

      expect((res.body as OrderBody).data).toMatchObject({
        prepaidConfirmed: true,
        locked: false,
        status: 'NEW',
      });
      expect((await eventsOf(order.id)).at(-1)).toMatchObject({
        fromStatus: 'NEW',
        toStatus: 'NEW',
        note: 'Transfer diterima',
      });
      await post(fx.auth, `/api/v1/orders/${order.id}/confirm`).expect(200);
    });

    it('dipanggil ulang tidak menambah riwayat', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await titipLocked(fx);
      await post(fx.auth, `/api/v1/orders/${order.id}/mark-prepaid`).expect(200);

      await post(fx.auth, `/api/v1/orders/${order.id}/mark-prepaid`).expect(200);

      expect(await eventsOf(order.id)).toHaveLength(2);
    });

    it('order yang tidak wajib transfer → 409 PREPAY_NOT_REQUIRED', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);

      const res = await post(fx.auth, `/api/v1/orders/${order.id}/mark-prepaid`).expect(409);

      expect(codeOf(res)).toBe('PREPAY_NOT_REQUIRED');
    });

    it('order yang sudah berjalan → 409 ORDER_STATUS_INVALID', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await titipLocked(fx);
      await setStatus(order.id, 'WAITING_DRIVER');

      const res = await post(fx.auth, `/api/v1/orders/${order.id}/mark-prepaid`).expect(409);

      expect(codeOf(res)).toBe('ORDER_STATUS_INVALID');
    });
  });

  describe('POST /orders/:id/cancel (FR-ORD-06)', () => {
    it('membatalkan dengan alasan; alasan tampil di detail dan riwayat', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);

      const res = await post(fx.auth, `/api/v1/orders/${order.id}/cancel`, {
        reason: '  Customer berubah pikiran ',
      }).expect(200);

      expect((res.body as OrderBody).data).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'Customer berubah pikiran',
      });
      expect((await eventsOf(order.id)).at(-1)).toMatchObject({
        fromStatus: 'NEW',
        toStatus: 'CANCELLED',
        note: 'Customer berubah pikiran',
      });
    });

    it.each([
      {},
      { reason: '' },
      { reason: '   ' },
      { reason: 'x'.repeat(501) },
      { reason: 'ok', extra: 1 },
    ])('alasan tidak valid %j → 400 dan order tidak berubah', async (body) => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);

      await post(fx.auth, `/api/v1/orders/${order.id}/cancel`, body).expect(400);

      expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
        'NEW',
      );
    });

    it.each(['NEW', 'CONFIRMED', 'WAITING_DRIVER', 'ASSIGNED', 'HEADING_PICKUP'] as const)(
      'boleh dibatalkan dari %s',
      async (status) => {
        const fx = await setupOrderFixture(app, prisma);
        const order = await createOrderViaApi(app, fx);
        await setStatus(order.id, status);

        await post(fx.auth, `/api/v1/orders/${order.id}/cancel`, { reason: 'uji' }).expect(200);
      },
    );

    it.each(['ON_TRIP', 'COMPLETED', 'CANCELLED'] as const)(
      'tidak boleh dibatalkan dari %s → 409 ORDER_NOT_CANCELLABLE',
      async (status) => {
        const fx = await setupOrderFixture(app, prisma);
        const order = await createOrderViaApi(app, fx);
        await setStatus(order.id, status);

        const res = await post(fx.auth, `/api/v1/orders/${order.id}/cancel`, {
          reason: 'uji',
        }).expect(409);

        expect(codeOf(res)).toBe('ORDER_NOT_CANCELLABLE');
        expect(
          (await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).cancelReason,
        ).toBeNull();
      },
    );

    it('order yang sudah dibatalkan tidak bisa dikonfirmasi', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);
      await post(fx.auth, `/api/v1/orders/${order.id}/cancel`, { reason: 'uji' }).expect(200);

      await post(fx.auth, `/api/v1/orders/${order.id}/confirm`).expect(409);
    });

    it('tercatat di audit log tanpa alasan bebas yang berisi data customer? alasan ikut tercatat sebagai body', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);
      await post(fx.auth, `/api/v1/orders/${order.id}/cancel`, { reason: 'uji audit' }).expect(200);

      const rows = await prisma.auditLog.findMany({ where: { action: 'order.cancel' } });

      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ entity: 'Order', entityId: order.id });
    });
  });

  describe('akses', () => {
    it.each(['confirm', 'mark-prepaid', 'cancel'])(
      '%s: order tidak ada → 404 ORDER_NOT_FOUND',
      async (action) => {
        const fx = await setupOrderFixture(app, prisma);

        const res = await post(fx.auth, `/api/v1/orders/tidak-ada/${action}`, {
          reason: 'uji',
        }).expect(404);

        expect(codeOf(res)).toBe('ORDER_NOT_FOUND');
      },
    );

    it('ADMIN di luar shift ditolak 403 ACTIVE_SHIFT_REQUIRED; COORDINATOR 403; tanpa login 401', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);
      const offShift = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
      const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });
      const path = `/api/v1/orders/${order.id}/confirm`;

      const res = await post(offShift.auth, path).expect(403);
      await post(coordinator.auth, path).expect(403);
      await request(httpServer(app)).post(path).expect(401);

      expect(codeOf(res)).toBe('ACTIVE_SHIFT_REQUIRED');
    });

    it('admin pengganti shift boleh melanjutkan order milik rekan sebelumnya', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx);
      await post(fx.auth, '/api/v1/shifts/end', {
        handoverNote: 'Order 001 menunggu konfirmasi',
      }).expect(200);
      const other = await createAdminOnShift(app, prisma);

      await post(other.auth, `/api/v1/orders/${order.id}/confirm`).expect(200);
    });
  });
});
