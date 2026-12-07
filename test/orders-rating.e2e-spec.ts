import { INestApplication } from '@nestjs/common';
import { OrderStatus, Role } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin, setOrderStatus } from './helpers/factories';
import { OrderBody, createOrderViaApi, setupOrderFixture } from './helpers/order-fixtures';

describe('Rating customer (FR-ORD-08) (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
  });

  const rate = (auth: string, id: string, body: object): request.Test =>
    request(httpServer(app))
      .post(`/api/v1/orders/${id}/rating`)
      .set('Authorization', auth)
      .send(body);
  const codeOf = (res: request.Response): string => (res.body as ErrorBody).error.code;
  const events = (orderId: string): Promise<{ toStatus: string; note: string | null }[]> =>
    prisma.orderEvent.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' } });

  async function completedOrder(): Promise<{ auth: string; id: string }> {
    const fx = await setupOrderFixture(app, prisma);
    const order = await createOrderViaApi(app, fx);
    await setOrderStatus(prisma, order.id, 'COMPLETED');
    return { auth: fx.auth, id: order.id };
  }

  it('menyimpan rating pada order selesai: tampil di detail, tercatat di riwayat dan audit', async () => {
    const { auth, id } = await completedOrder();

    const res = await rate(auth, id, { rating: 5 }).expect(200);

    expect((res.body as OrderBody).data).toMatchObject({ id, status: 'COMPLETED', rating: 5 });
    expect((await events(id)).at(-1)).toMatchObject({ toStatus: 'COMPLETED', note: 'Rating 5' });
    expect(await prisma.auditLog.count({ where: { action: 'order.rate', entityId: id } })).toBe(1);
    const detail = await request(httpServer(app))
      .get(`/api/v1/orders/${id}`)
      .set('Authorization', auth)
      .expect(200);
    expect((detail.body as OrderBody).data).toMatchObject({ rating: 5 });
  });

  it('boleh dikoreksi dan nilai lama tercatat; nilai yang sama tidak menambah riwayat', async () => {
    const { auth, id } = await completedOrder();
    await rate(auth, id, { rating: 5 }).expect(200);
    const before = (await events(id)).length;

    await rate(auth, id, { rating: 5 }).expect(200);
    const res = await rate(auth, id, { rating: 3 }).expect(200);

    expect((res.body as OrderBody).data).toMatchObject({ rating: 3 });
    const after = await events(id);
    expect(after).toHaveLength(before + 1);
    expect(after.at(-1)?.note).toBe('Rating diubah 5 → 3');
  });

  it.each([
    ['nol', { rating: 0 }],
    ['enam', { rating: 6 }],
    ['negatif', { rating: -1 }],
    ['pecahan', { rating: 4.5 }],
    ['teks', { rating: '5' }],
    ['kosong', {}],
    ['field tak dikenal', { rating: 5, comment: 'bagus' }],
  ])('rating tidak valid (%s) → 400 dan tidak tersimpan', async (_label, body) => {
    const { auth, id } = await completedOrder();

    await rate(auth, id, body).expect(400);

    expect((await prisma.order.findUniqueOrThrow({ where: { id } })).rating).toBeNull();
  });

  it.each([
    'NEW',
    'CONFIRMED',
    'WAITING_DRIVER',
    'ASSIGNED',
    'HEADING_PICKUP',
    'ON_TRIP',
    'CANCELLED',
  ] as OrderStatus[])('order %s belum bisa dinilai → 409 ORDER_STATUS_INVALID', async (status) => {
    const fx = await setupOrderFixture(app, prisma);
    const order = await createOrderViaApi(app, fx);
    await setOrderStatus(prisma, order.id, status);

    const res = await rate(fx.auth, order.id, { rating: 4 }).expect(409);

    expect(codeOf(res)).toBe('ORDER_STATUS_INVALID');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).rating).toBeNull();
  });

  it('order tidak ada → 404; di luar shift 403; COORDINATOR 403; tanpa login 401', async () => {
    const { auth, id } = await completedOrder();
    const offShift = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
    const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });

    expect(codeOf(await rate(auth, 'tidak-ada', { rating: 5 }).expect(404))).toBe(
      'ORDER_NOT_FOUND',
    );
    expect(codeOf(await rate(offShift.auth, id, { rating: 5 }).expect(403))).toBe(
      'ACTIVE_SHIFT_REQUIRED',
    );
    await rate(coordinator.auth, id, { rating: 5 }).expect(403);
    await request(httpServer(app))
      .post(`/api/v1/orders/${id}/rating`)
      .send({ rating: 5 })
      .expect(401);
  });

  it('database menolak rating di luar 1..5 walau aplikasi dilewati (CHECK)', async () => {
    const { id } = await completedOrder();

    await expect(prisma.order.update({ where: { id }, data: { rating: 9 } })).rejects.toThrow();
    await expect(prisma.order.update({ where: { id }, data: { rating: 0 } })).rejects.toThrow();
  });

  it('rating tidak ikut di kartu order (daftar), hanya di detail', async () => {
    const { auth, id } = await completedOrder();
    await rate(auth, id, { rating: 4 }).expect(200);

    const list = await request(httpServer(app))
      .get('/api/v1/orders?status=COMPLETED')
      .set('Authorization', auth)
      .expect(200);

    const card = (list.body as { data: Record<string, unknown>[] }).data.find(
      (o) => o['id'] === id,
    );
    expect(card).toBeDefined();
    expect(card).not.toHaveProperty('rating');
  });
});
