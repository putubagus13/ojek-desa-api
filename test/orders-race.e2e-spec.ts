import { INestApplication } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { setOrderStatus } from './helpers/factories';
import { OrderFixture, createOrderViaApi, setupOrderFixture } from './helpers/order-fixtures';

/**
 * Balapan antar admin: order dibaca (status lama) lalu statusnya berubah sebelum UPDATE jalan.
 * Dibuat deterministik dengan menyodorkan pembacaan basi, karena dua request serentak sungguhan
 * tidak selalu bertabrakan. UPDATE harus bersyarat status asal supaya perubahan orang lain tidak tertimpa.
 */
describe('Order: perubahan serentak (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  afterEach(() => jest.restoreAllMocks());

  /** Order NEW yang di database sudah berpindah ke `actual`, sementara request berikutnya masih membaca NEW. */
  async function staleOrder(
    fx: OrderFixture,
    actual: OrderStatus,
    extra: object = {},
  ): Promise<string> {
    const order = await createOrderViaApi(app, fx, extra);
    const stale = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: {
        customer: { select: { id: true, name: true, phone: true } },
        createdBy: { select: { id: true, name: true } },
      },
    });
    await setOrderStatus(prisma, order.id, actual);
    jest.spyOn(prisma.order, 'findUnique').mockResolvedValueOnce(stale);
    return order.id;
  }

  const send = (
    method: 'post' | 'patch',
    auth: string,
    path: string,
    body: object = {},
  ): request.Test => request(httpServer(app))[method](path).set('Authorization', auth).send(body);
  const statusOf = async (id: string): Promise<string> =>
    (await prisma.order.findUniqueOrThrow({ where: { id } })).status;
  const codeOf = (res: request.Response): string => (res.body as ErrorBody).error.code;

  it('konfirmasi: order yang baru dibatalkan rekan tidak hidup kembali', async () => {
    const fx = await setupOrderFixture(app, prisma);
    const id = await staleOrder(fx, 'CANCELLED');

    const res = await send('post', fx.auth, `/api/v1/orders/${id}/confirm`).expect(409);

    expect(codeOf(res)).toBe('ORDER_STATUS_INVALID');
    expect(await statusOf(id)).toBe('CANCELLED');
    expect(await prisma.orderEvent.count({ where: { orderId: id, toStatus: 'CONFIRMED' } })).toBe(
      0,
    );
  });

  it('pembatalan: order yang baru berangkat tidak bisa dibatalkan', async () => {
    const fx = await setupOrderFixture(app, prisma);
    const id = await staleOrder(fx, 'ON_TRIP');

    const res = await send('post', fx.auth, `/api/v1/orders/${id}/cancel`, {
      reason: 'uji',
    }).expect(409);

    expect(codeOf(res)).toBe('ORDER_STATUS_INVALID');
    expect(await statusOf(id)).toBe('ON_TRIP');
  });

  it('ubah order: order yang baru masuk dispatch tidak tertimpa', async () => {
    const fx = await setupOrderFixture(app, prisma);
    const id = await staleOrder(fx, 'WAITING_DRIVER');

    const res = await send('patch', fx.auth, `/api/v1/orders/${id}`, { note: 'terlambat' }).expect(
      409,
    );

    expect(codeOf(res)).toBe('ORDER_STATUS_INVALID');
    expect((await prisma.order.findUniqueOrThrow({ where: { id } })).note).toBeNull();
  });

  it('transfer diterima: order yang baru dibatalkan tidak diubah', async () => {
    const fx = await setupOrderFixture(app, prisma);
    const id = await staleOrder(fx, 'CANCELLED', { service: 'TITIP', estPurchase: 150_000 });

    await send('post', fx.auth, `/api/v1/orders/${id}/mark-prepaid`).expect(409);

    expect((await prisma.order.findUniqueOrThrow({ where: { id } })).prepaidConfirmed).toBe(false);
  });
});
