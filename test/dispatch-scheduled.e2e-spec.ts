import { INestApplication } from '@nestjs/common';
import {
  SCHEDULED_RETRY_BACKOFF_MS,
  ScheduledDispatchService,
} from '../src/modules/dispatch/scheduled-dispatch.service';
import { DispatchCloseService } from '../src/modules/dispatch/dispatch-close.service';
import { DispatchRoundService } from '../src/modules/dispatch/dispatch-round.service';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { dispatchOrder, readyDriver, setupDispatch } from './helpers/dispatch-fixtures';
import { createOrderViaApi } from './helpers/order-fixtures';
import { useE2eApp } from './helpers/e2e-app';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';

const GROUP_ID = -1009999999999;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

import { httpServer } from './helpers/create-test-app';

const confirmOrder = (app: INestApplication, auth: string, id: string): Promise<unknown> =>
  request(httpServer(app))
    .post(`/api/v1/orders/${id}/confirm`)
    .set('Authorization', auth)
    .expect(200);

describe('Order terjadwal: dispatch otomatis dibuka pada waktunya (FR-ORD-10) (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let fake: FakeTelegram;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
    fake = fakeTelegramOf(context.app);
  });
  beforeEach(() => fake.reset());

  const scheduler = (): ScheduledDispatchService => app.get(ScheduledDispatchService);
  const inHours = (hours: number): Date => new Date(Date.now() + hours * HOUR_MS);
  const orderRow = (id: string): Promise<{ status: string }> =>
    prisma.order.findUniqueOrThrow({ where: { id }, select: { status: true } });
  const roundsOf = (
    orderId: string,
  ): Promise<{ status: string; opensAt: Date; closesAt: Date | null; attempt: number }[]> =>
    prisma.dispatchRound.findMany({ where: { orderId }, orderBy: { opensAt: 'asc' } });
  const scheduled = (hours: number): Promise<Awaited<ReturnType<typeof setupDispatch>>> =>
    setupDispatch(app, prisma, { scheduledAt: inHours(hours).toISOString() });

  it('belum waktunya: order jemput 3 jam lagi tidak dibuka; 60 menit sebelum jemput dibuka', async () => {
    const { orderId } = await scheduled(3);

    expect(await scheduler().openDue(new Date())).toBe(0);
    expect(await scheduler().openDue(inHours(1.9))).toBe(0);
    expect(await roundsOf(orderId)).toHaveLength(0);
    expect(await scheduler().openDue(inHours(2))).toBe(1);

    expect((await orderRow(orderId)).status).toBe('WAITING_DRIVER');
  });

  it('membuka ronde AUTO oleh sistem dengan jendela terjadwal 30 menit, posting ke grup, dan riwayat', async () => {
    const { orderId } = await scheduled(1);

    await scheduler().openDue(new Date());

    const [round] = await roundsOf(orderId);
    expect(round).toMatchObject({ status: 'OPEN', attempt: 1 });
    expect(
      ((round?.closesAt?.getTime() ?? 0) - (round?.opensAt.getTime() ?? 0)) / MINUTE_MS,
    ).toBeCloseTo(30, 0);
    const events = await prisma.orderEvent.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
    });
    expect(events.at(-1)).toMatchObject({
      toStatus: 'WAITING_DRIVER',
      actorType: 'SYSTEM',
      note: 'Dispatch terjadwal dibuka otomatis (ronde 1)',
    });
    expect(
      fake
        .callsTo('sendMessage')
        .some((c) => (c.payload as { chat_id?: number }).chat_id === GROUP_ID),
    ).toBe(true);
  });

  it('idempoten: dipindai berulang atau serentak hanya membuka satu ronde dan satu pesan grup', async () => {
    const { orderId } = await scheduled(1);

    const results = await Promise.all([
      scheduler().openDue(new Date()),
      scheduler().openDue(new Date()),
    ]);
    await scheduler().openDue(new Date());

    expect(results.reduce((a, b) => a + b, 0)).toBe(1);
    expect(await roundsOf(orderId)).toHaveLength(1);
    expect(
      fake
        .callsTo('sendMessage')
        .filter((c) => (c.payload as { chat_id?: number }).chat_id === GROUP_ID),
    ).toHaveLength(1);
  });

  it('order tanpa jadwal, belum dikonfirmasi, terkunci transfer, atau sudah ditangani admin tidak disentuh', async () => {
    const { fx, orderId: plainId } = await setupDispatch(app, prisma);
    const extra = async (extraBody: object, confirm = true): Promise<string> => {
      const order = await createOrderViaApi(app, fx, {
        scheduledAt: inHours(1).toISOString(),
        ...extraBody,
      });
      if (confirm) await confirmOrder(app, fx.auth, order.id);
      return order.id;
    };
    const unconfirmedId = await extra({}, false);
    const lockedId = await extra({});
    await prisma.order.update({
      where: { id: lockedId },
      data: { prepayRequired: true, prepaidConfirmed: false },
    });
    const byAdminId = await extra({});
    await dispatchOrder(app, fx.auth, byAdminId).expect(200);
    const before = await roundsOf(byAdminId);

    expect(await scheduler().openDue(inHours(1))).toBe(0);

    expect((await orderRow(plainId)).status).toBe('CONFIRMED');
    expect((await orderRow(unconfirmedId)).status).toBe('NEW');
    expect((await orderRow(lockedId)).status).toBe('CONFIRMED');
    expect(await roundsOf(byAdminId)).toHaveLength(before.length);
  });

  it('order yang sudah NO_DRIVER tidak dibuka lagi', async () => {
    const { orderId } = await scheduled(1);
    await prisma.dispatchRound.create({
      data: { orderId, mode: 'AUTO', status: 'EXPIRED', attempt: 2, closedAt: new Date() },
    });

    expect(await scheduler().openDue(inHours(1))).toBe(0);
  });

  it('jeda dari pengaturan dihormati: lead 15 menit membuat order jemput 1 jam lagi belum dibuka', async () => {
    const { orderId } = await scheduled(1);
    await prisma.appSetting.create({ data: { key: 'dispatch.scheduledLeadMin', value: 15 } });

    expect(await scheduler().openDue(new Date())).toBe(0);
    expect(await scheduler().openDue(new Date(Date.now() + 46 * MINUTE_MS))).toBe(1);
    expect(await roundsOf(orderId)).toHaveLength(1);
  });

  it('waktu jemput sudah lewat tetap dibuka (tidak menggantung)', async () => {
    const { orderId } = await scheduled(1);

    expect(await scheduler().openDue(inHours(5))).toBe(1);
    expect((await orderRow(orderId)).status).toBe('WAITING_DRIVER');
  });

  it('gagal memposting ke grup: order tetap CONFIRMED, dicoba lagi hanya setelah jeda', async () => {
    const { orderId } = await scheduled(1);
    fake.failNext(1, 500, 'sendMessage');

    expect(await scheduler().openDue(new Date())).toBe(0);
    expect((await orderRow(orderId)).status).toBe('CONFIRMED');
    const attempts = fake.callsTo('sendMessage').length;
    expect(await scheduler().openDue(new Date())).toBe(0);
    expect(fake.callsTo('sendMessage')).toHaveLength(attempts);

    expect(
      await scheduler().openDue(new Date(Date.now() + SCHEDULED_RETRY_BACKOFF_MS + MINUTE_MS)),
    ).toBe(1);
    expect((await orderRow(orderId)).status).toBe('WAITING_DRIVER');
  });

  it('ronde ulang setelah ronde pertama kosong mewarisi jendela terjadwal (bukan jendela 30 detik)', async () => {
    const { orderId } = await scheduled(1);
    await scheduler().openDue(new Date());
    const first = await prisma.dispatchRound.findFirstOrThrow({ where: { orderId } });

    await app.get(DispatchCloseService).close(first.id, 'CLOSE');

    const rounds = await roundsOf(orderId);
    expect(rounds.map((r) => [r.attempt, r.status])).toEqual([
      [1, 'EXPIRED'],
      [2, 'OPEN'],
    ]);
    const retry = rounds[1];
    expect(
      ((retry?.closesAt?.getTime() ?? 0) - (retry?.opensAt.getTime() ?? 0)) / MINUTE_MS,
    ).toBeCloseTo(30, 0);
  });

  it('ronde terjadwal berjalan seperti biasa: driver menekan AMBIL lalu ditetapkan lewat jalur yang sama', async () => {
    const { orderId, zones } = await scheduled(1);
    const driver = await readyDriver(prisma, zones.A);
    await scheduler().openDue(new Date());
    const [round] = await roundsOf(orderId);
    const roundId = (await prisma.dispatchRound.findFirstOrThrow({ where: { orderId } })).id;

    expect(round?.status).toBe('OPEN');
    expect(await app.get(DispatchRoundService).recordInterest(driver.id, roundId)).toMatchObject({
      status: 'RECORDED',
    });
    await app.get(DispatchCloseService).close(roundId, 'CLOSE');

    expect(await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({
      status: 'ASSIGNED',
      driverId: driver.id,
    });
  });
});
