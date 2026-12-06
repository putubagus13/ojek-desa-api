import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { Role } from '@prisma/client';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { DispatchRoundService } from '../src/modules/dispatch/dispatch-round.service';
import { DISPATCH_QUEUE } from '../src/modules/queue/queue.constants';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import {
  DispatchFixture,
  dispatchOrder,
  readyDriver,
  setupDispatch,
} from './helpers/dispatch-fixtures';
import { ErrorBody, useE2eApp } from './helpers/e2e-app';
import { createDriver, createUserAndLogin, setOrderStatus } from './helpers/factories';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';
import { OrderBody, createOrderViaApi, setupOrderFixture } from './helpers/order-fixtures';

const GROUP_ID = -1009999999999;

describe('Dispatch otomatis: membuka ronde dan mencatat minat (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let fake: FakeTelegram;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
    fake = fakeTelegramOf(context.app);
  });
  beforeEach(() => fake.reset());

  const queue = (): Queue => app.get<Queue>(getQueueToken(DISPATCH_QUEUE));
  const rounds = (): DispatchRoundService => app.get(DispatchRoundService);
  const codeOf = (res: request.Response): string => (res.body as ErrorBody).error.code;
  const roundsOf = (
    orderId: string,
  ): Promise<
    {
      id: string;
      status: string;
      attempt: number;
      telegramMessageId: number | null;
      closesAt: Date | null;
    }[]
  > => prisma.dispatchRound.findMany({ where: { orderId }, orderBy: { opensAt: 'asc' } });

  describe('POST /orders/:id/dispatch', () => {
    it('membuka ronde: order WAITING_DRIVER, ronde OPEN, riwayat dicatat, kartu memuat ronde', async () => {
      const { fx, orderId } = await setupDispatch(app, prisma);

      const res = await dispatchOrder(app, fx.auth, orderId).expect(200);

      const [round] = await roundsOf(orderId);
      expect(round).toMatchObject({ status: 'OPEN', attempt: 1 });
      const windowMs = (round?.closesAt?.getTime() ?? 0) - Date.now();
      expect(windowMs).toBeGreaterThan(25_000);
      expect(windowMs).toBeLessThanOrEqual(30_000);
      expect((res.body as OrderBody & { data: { round: object } }).data).toMatchObject({
        status: 'WAITING_DRIVER',
        round: { id: round?.id, attempt: 1, interestCount: 0 },
      });
      const events = await prisma.orderEvent.findMany({
        where: { orderId },
        orderBy: { createdAt: 'asc' },
      });
      expect(events.at(-1)).toMatchObject({
        fromStatus: 'CONFIRMED',
        toStatus: 'WAITING_DRIVER',
        actorType: 'ADMIN',
      });
    });

    it('memposting ke grup dengan tombol AMBIL, tanpa nomor atau alamat customer', async () => {
      const { fx, orderId } = await setupDispatch(app, prisma, {
        customer: { phone: '081234567890', name: 'Sari Dewi' },
      });

      await dispatchOrder(app, fx.auth, orderId).expect(200);

      const [round] = await roundsOf(orderId);
      const post = fake.callsTo('sendMessage')[0]?.payload as {
        chat_id: number;
        text: string;
        reply_markup: { inline_keyboard: { text: string; callback_data: string }[][] };
      };
      expect(post.chat_id).toBe(GROUP_ID);
      expect(post.reply_markup.inline_keyboard.flat()).toEqual([
        { text: 'AMBIL', callback_data: `amb:${round?.id}` },
      ]);
      expect(post.text).toContain('ORDER #001');
      expect(post.text).toContain('Jemput: Patokan 1');
      expect(post.text).not.toMatch(/\d{9,}|Sari|0812/);
      expect(round?.telegramMessageId).toBe(1);
    });

    it('menjadwalkan job penutupan di BullMQ dengan jobId per ronde dan tunda sesuai jendela', async () => {
      const { fx, orderId } = await setupDispatch(app, prisma);

      await dispatchOrder(app, fx.auth, orderId).expect(200);

      const [round] = await roundsOf(orderId);
      const job = await queue().getJob(`close_${round?.id}`);
      expect(job?.name).toBe('closeRound');
      expect(job?.data).toEqual({ roundId: round?.id });
      expect(job?.opts.delay).toBe(30_000);
    });

    it('dua dispatch bersamaan: satu berhasil, satu 409 DISPATCH_ALREADY_OPEN, dan hanya satu ronde', async () => {
      const { fx, orderId } = await setupDispatch(app, prisma);

      const results = await Promise.all([
        dispatchOrder(app, fx.auth, orderId),
        dispatchOrder(app, fx.auth, orderId),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(codeOf(results.find((r) => r.status === 409) as request.Response)).toMatch(
        /DISPATCH_ALREADY_OPEN|ORDER_STATUS_INVALID|DISPATCH_NOT_AVAILABLE/,
      );
      expect(await roundsOf(orderId)).toHaveLength(1);
      expect(fake.callsTo('sendMessage')).toHaveLength(1);
    });

    it('order yang sudah punya ronde terbuka → 409 DISPATCH_ALREADY_OPEN', async () => {
      const { fx, orderId } = await setupDispatch(app, prisma);
      await dispatchOrder(app, fx.auth, orderId).expect(200);

      const res = await dispatchOrder(app, fx.auth, orderId).expect(409);

      expect(codeOf(res)).toBe('DISPATCH_ALREADY_OPEN');
    });

    it.each(['NEW', 'ASSIGNED', 'CANCELLED', 'COMPLETED'] as const)(
      'order berstatus %s → 409 DISPATCH_NOT_AVAILABLE',
      async (status) => {
        const { fx, orderId } = await setupDispatch(app, prisma);
        await setOrderStatus(prisma, orderId, status);

        const res = await dispatchOrder(app, fx.auth, orderId).expect(409);

        expect(codeOf(res)).toBe('DISPATCH_NOT_AVAILABLE');
        expect(await roundsOf(orderId)).toHaveLength(0);
      },
    );

    it('order terkunci menunggu transfer → 409 PREPAY_REQUIRED', async () => {
      const fx = await setupOrderFixture(app, prisma);
      const order = await createOrderViaApi(app, fx, { service: 'TITIP', estPurchase: 150_000 });
      await setOrderStatus(prisma, order.id, 'CONFIRMED');

      const res = await dispatchOrder(app, fx.auth, order.id).expect(409);

      expect(codeOf(res)).toBe('PREPAY_REQUIRED');
    });

    it('gagal memposting ke grup → 502 BOT_UNAVAILABLE, ronde dibatalkan, order kembali CONFIRMED', async () => {
      const { fx, orderId } = await setupDispatch(app, prisma);
      fake.failNext(1, 500, 'sendMessage');

      const res = await dispatchOrder(app, fx.auth, orderId).expect(502);

      expect(codeOf(res)).toBe('BOT_UNAVAILABLE');
      expect(await roundsOf(orderId)).toMatchObject([{ status: 'CANCELLED' }]);
      expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe(
        'CONFIRMED',
      );
      expect(await queue().getJobs(['delayed', 'waiting'])).toHaveLength(0);
    });

    it('akses: ADMIN di luar shift 403, COORDINATOR 403, order tidak ada 404, mode MANUAL 400, OWNER boleh', async () => {
      const { fx, orderId } = await setupDispatch(app, prisma);
      const offShift = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
      const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });
      const owner = await createUserAndLogin(app, prisma, { role: Role.OWNER });

      await dispatchOrder(app, offShift.auth, orderId).expect(403);
      await dispatchOrder(app, coordinator.auth, orderId).expect(403);
      expect(codeOf(await dispatchOrder(app, fx.auth, 'tidak-ada').expect(404))).toBe(
        'ORDER_NOT_FOUND',
      );
      await request(httpServer(app))
        .post(`/api/v1/orders/${orderId}/dispatch`)
        .set('Authorization', fx.auth)
        .send({ mode: 'MANUAL' })
        .expect(400);
      await dispatchOrder(app, owner.auth, orderId).expect(200);
    });
  });

  describe('catatan minat', () => {
    async function openRound(): Promise<{ fix: DispatchFixture; roundId: string }> {
      const fix = await setupDispatch(app, prisma);
      await dispatchOrder(app, fix.fx.auth, fix.orderId).expect(200);
      const [round] = await roundsOf(fix.orderId);
      return { fix, roundId: round?.id ?? '' };
    }

    it('driver READY: tercatat dengan zona saat menekan; menekan lagi tidak menggandakan', async () => {
      const { fix, roundId } = await openRound();
      const driver = await readyDriver(prisma, fix.zones.A);

      const first = await rounds().recordInterest(driver.id, roundId);
      const again = await rounds().recordInterest(driver.id, roundId);

      expect(first).toEqual({ status: 'RECORDED', count: 1 });
      expect(again).toEqual({ status: 'ALREADY', count: 1 });
      expect(await prisma.dispatchInterest.findMany()).toMatchObject([
        { driverId: driver.id, zoneIdAtTap: fix.zones.A },
      ]);
    });

    it('peminat pertama menjadwalkan penetapan cepat sekali (jobId ronde); peminat kedua tidak menambah', async () => {
      const { fix, roundId } = await openRound();
      const a = await readyDriver(prisma, fix.zones.A);
      const b = await readyDriver(prisma, fix.zones.B);

      await rounds().recordInterest(a.id, roundId);
      await rounds().recordInterest(b.id, roundId);

      const job = await queue().getJob(`fast_${roundId}`);
      expect(job?.name).toBe('fastAssign');
      expect(job?.opts.delay).toBe(10_000);
      expect(
        (await queue().getJobs(['delayed'])).filter((j) => j.name === 'fastAssign'),
      ).toHaveLength(1);
    });

    it.each(['OFF', 'BREAK', 'BUSY'] as const)(
      'driver %s tidak bisa mengambil → NOT_READY',
      async (workStatus) => {
        const { fix, roundId } = await openRound();
        const driver = await createDriver(prisma, {
          accountStatus: 'ACTIVE',
          telegramUserId: 7001n,
          workStatus,
          zoneId: workStatus === 'OFF' ? null : fix.zones.A,
        });

        expect(await rounds().recordInterest(driver.id, roundId)).toEqual({ status: 'NOT_READY' });
        expect(await prisma.dispatchInterest.count()).toBe(0);
      },
    );

    it('driver tertangguhkan tidak bisa mengambil', async () => {
      const { fix, roundId } = await openRound();
      const driver = await readyDriver(prisma, fix.zones.A);
      await prisma.driver.update({
        where: { id: driver.id },
        data: { accountStatus: 'SUSPENDED', workStatus: 'OFF', zoneId: null, readySince: null },
      });

      expect(await rounds().recordInterest(driver.id, roundId)).toEqual({ status: 'NOT_READY' });
    });

    it('ronde sudah ditutup, lewat batas waktu, atau tidak ada → ROUND_CLOSED', async () => {
      const { fix, roundId } = await openRound();
      const driver = await readyDriver(prisma, fix.zones.A);

      expect(await rounds().recordInterest(driver.id, 'tidak-ada')).toEqual({
        status: 'ROUND_CLOSED',
      });
      await prisma.dispatchRound.update({
        where: { id: roundId },
        data: { closesAt: new Date(Date.now() - 1000) },
      });
      expect(await rounds().recordInterest(driver.id, roundId)).toEqual({ status: 'ROUND_CLOSED' });
      await prisma.dispatchRound.update({
        where: { id: roundId },
        data: { status: 'CLOSED', closesAt: new Date(Date.now() + 60_000) },
      });
      expect(await rounds().recordInterest(driver.id, roundId)).toEqual({ status: 'ROUND_CLOSED' });
    });

    it('driver yang pernah ditetapkan ke order ini lalu mundur dikecualikan', async () => {
      const { fix, roundId } = await openRound();
      const driver = await readyDriver(prisma, fix.zones.A);
      await prisma.dispatchRound.create({
        data: { orderId: fix.orderId, mode: 'AUTO', status: 'CLOSED', winnerDriverId: driver.id },
      });

      expect(await rounds().recordInterest(driver.id, roundId)).toEqual({ status: 'EXCLUDED' });
    });
  });
});
