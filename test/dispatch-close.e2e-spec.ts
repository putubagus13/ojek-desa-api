import { INestApplication } from '@nestjs/common';
import { Driver, Role } from '@prisma/client';
import request from 'supertest';
import { DispatchCloseService } from '../src/modules/dispatch/dispatch-close.service';
import { DispatchRoundService } from '../src/modules/dispatch/dispatch-round.service';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  DispatchFixture,
  dispatchOrder,
  openRoundFor,
  readyDriver,
  setupDispatch,
} from './helpers/dispatch-fixtures';
import { httpServer } from './helpers/create-test-app';
import { useE2eApp } from './helpers/e2e-app';
import { createDriver, createUserAndLogin } from './helpers/factories';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';
import { createOrderViaApi } from './helpers/order-fixtures';
import { Listener, connectListener, listenOnRandomPort } from './helpers/realtime-client';

describe('Dispatch otomatis: memilih pemenang (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let fake: FakeTelegram;
  let baseUrl: string;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
    fake = fakeTelegramOf(context.app);
  });
  beforeAll(async () => {
    baseUrl = await listenOnRandomPort(app);
  });
  beforeEach(() => fake.reset());

  const closer = (): DispatchCloseService => app.get(DispatchCloseService);
  const rounds = (): DispatchRoundService => app.get(DispatchRoundService);
  const order = (id: string): ReturnType<typeof prisma.order.findUniqueOrThrow> =>
    prisma.order.findUniqueOrThrow({ where: { id } });
  const driverRow = (id: string): Promise<Driver> =>
    prisma.driver.findUniqueOrThrow({ where: { id } });
  const resultOf = async (roundId: string, driverId: string): Promise<string | null | undefined> =>
    (
      await prisma.dispatchInterest.findUnique({
        where: { roundId_driverId: { roundId, driverId } },
      })
    )?.result;
  const dmsTo = (telegramId: bigint): string[] =>
    fake
      .callsTo('sendMessage')
      .filter((c) => c.payload.chat_id === Number(telegramId))
      .map((c) => String(c.payload.text));

  const open = (extra: object = {}): Promise<{ fix: DispatchFixture; roundId: string }> =>
    openRoundFor(app, prisma, extra);
  const tap = (
    driver: Driver,
    roundId: string,
  ): ReturnType<DispatchRoundService['recordInterest']> =>
    rounds().recordInterest(driver.id, roundId);

  describe('aturan penutupan', () => {
    it('penetapan cepat diabaikan bila peminat lebih dari satu; ronde tetap terbuka sampai akhir jendela', async () => {
      const { fix, roundId } = await open();
      await tap(await readyDriver(prisma, fix.zones.A), roundId);
      await tap(await readyDriver(prisma, fix.zones.B), roundId);

      await closer().close(roundId, 'FAST');

      expect(
        (await prisma.dispatchRound.findUniqueOrThrow({ where: { id: roundId } })).status,
      ).toBe('OPEN');
      expect((await order(fix.orderId)).status).toBe('WAITING_DRIVER');
    });

    it('penetapan cepat tanpa pemenang sah tidak mengakhiri ronde (menunggu penutupan akhir)', async () => {
      const { fix, roundId } = await open();
      const driver = await readyDriver(prisma, fix.zones.A);
      await tap(driver, roundId);
      await prisma.driver.update({
        where: { id: driver.id },
        data: { workStatus: 'OFF', zoneId: null, readySince: null },
      });

      await closer().close(roundId, 'FAST');

      expect(
        (await prisma.dispatchRound.findUniqueOrThrow({ where: { id: roundId } })).status,
      ).toBe('OPEN');
    });

    it('menutup dua kali idempoten: satu penetapan, satu set DM', async () => {
      const { fix, roundId } = await open();
      const driver = await readyDriver(prisma, fix.zones.A);
      await tap(driver, roundId);
      fake.reset();

      await closer().close(roundId, 'CLOSE');
      const dmsAfterFirst = fake.callsTo('sendMessage').length;
      await closer().close(roundId, 'CLOSE');
      await closer().close(roundId, 'FAST');

      expect(fake.callsTo('sendMessage')).toHaveLength(dmsAfterFirst);
      expect(
        await prisma.orderEvent.count({ where: { orderId: fix.orderId, toStatus: 'ASSIGNED' } }),
      ).toBe(1);
    });

    it('penutupan serentak: hanya satu yang menetapkan (ronde dikunci FOR UPDATE)', async () => {
      const { fix, roundId } = await open();
      const driver = await readyDriver(prisma, fix.zones.A);
      await tap(driver, roundId);

      await Promise.all([
        closer().close(roundId, 'CLOSE'),
        closer().close(roundId, 'CLOSE'),
        closer().close(roundId, 'FAST'),
      ]);

      expect(
        await prisma.orderEvent.count({ where: { orderId: fix.orderId, toStatus: 'ASSIGNED' } }),
      ).toBe(1);
      expect((await order(fix.orderId)).driverId).toBe(driver.id);
      // Penutup yang kalah berebut tidak boleh menimpa ronde yang sudah diputuskan, atau membuka ronde ulang.
      expect(
        await prisma.dispatchRound.findMany({ where: { orderId: fix.orderId } }),
      ).toMatchObject([{ id: roundId, status: 'CLOSED', winnerDriverId: driver.id }]);
    });

    it('peminat yang sudah OFF saat ditutup dilewati (INELIGIBLE); peminat sah berikutnya menang', async () => {
      const { fix, roundId } = await open();
      const best = await readyDriver(prisma, fix.zones.A, { name: 'Terbaik' });
      const next = await readyDriver(prisma, fix.zones.B, { name: 'Cadangan' });
      await tap(best, roundId);
      await tap(next, roundId);
      await prisma.driver.update({
        where: { id: best.id },
        data: { workStatus: 'OFF', zoneId: null, readySince: null },
      });
      fake.reset();

      await closer().close(roundId, 'CLOSE');

      expect((await order(fix.orderId)).driverId).toBe(next.id);
      expect(await resultOf(roundId, best.id)).toBe('INELIGIBLE');
      expect(dmsTo(best.telegramUserId ?? 0n)[0]).toContain('tidak memenuhi syarat');
    });

    it('driver READY yang masih memegang order aktif tidak pernah ditetapkan lagi', async () => {
      const { fix, roundId } = await open();
      const holder = await readyDriver(prisma, fix.zones.A);
      const customer = await prisma.customer.create({ data: { phone: '6281200000097' } });
      const admin = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
      await prisma.order.create({
        data: {
          code: '261207-777',
          dateKey: '261207',
          dailyNumber: 777,
          service: 'OJEK',
          status: 'ON_TRIP',
          customerId: customer.id,
          pickupText: 'x',
          dropText: 'y',
          pickupZoneId: fix.zones.A,
          distanceMeters: 1000,
          fare: 5000,
          isOutOfZone: false,
          createdById: admin.user.id,
          driverId: holder.id,
        },
      });
      await tap(holder, roundId);

      await closer().close(roundId, 'CLOSE');

      expect((await order(fix.orderId)).driverId).toBeNull();
      expect(await resultOf(roundId, holder.id)).toBe('INELIGIBLE');
    });

    it('driver yang berminat di dua order lalu dua ronde ditutup bersamaan: hanya mendapat satu order (NFR-03)', async () => {
      const first = await open();
      const secondOrder = await createOrderViaApi(app, first.fix.fx);
      await request(httpServer(app))
        .post(`/api/v1/orders/${secondOrder.id}/confirm`)
        .set('Authorization', first.fix.fx.auth)
        .expect(200);
      await dispatchOrder(app, first.fix.fx.auth, secondOrder.id).expect(200);
      const secondRound = await prisma.dispatchRound.findFirstOrThrow({
        where: { orderId: secondOrder.id },
      });
      const driver = await readyDriver(prisma, first.fix.zones.A);
      await tap(driver, first.roundId);
      await tap(driver, secondRound.id);

      await Promise.all([
        closer().close(first.roundId, 'CLOSE'),
        closer().close(secondRound.id, 'CLOSE'),
      ]);

      const held = await prisma.order.count({ where: { driverId: driver.id, status: 'ASSIGNED' } });
      expect(held).toBe(1);
      expect((await prisma.driver.findUniqueOrThrow({ where: { id: driver.id } })).workStatus).toBe(
        'BUSY',
      );
    });

    it('order dibatalkan saat penetapan: semuanya dibatalkan, driver tetap READY, tanpa pesan', async () => {
      const { fix, roundId } = await open();
      const driver = await readyDriver(prisma, fix.zones.A);
      await tap(driver, roundId);
      await prisma.order.update({ where: { id: fix.orderId }, data: { status: 'CANCELLED' } });
      fake.reset();

      await closer().close(roundId, 'CLOSE');

      expect(await driverRow(driver.id)).toMatchObject({ workStatus: 'READY' });
      expect(
        (await prisma.dispatchRound.findUniqueOrThrow({ where: { id: roundId } })).status,
      ).toBe('CANCELLED');
      expect(fake.calls).toHaveLength(0);
    });
  });

  describe('order luar zona (PRD 7.4)', () => {
    const readyCount = async (fix: DispatchFixture, count: number): Promise<Driver[]> => {
      const list: Driver[] = [];
      for (let i = 0; i < count; i += 1)
        list.push(await readyDriver(prisma, fix.zones.A, { waitingMinutes: 10 + i }));
      return list;
    };

    it('driver READY tidak cukup (sisa < 2): tidak ada yang sah, ronde kedaluwarsa dengan alasannya', async () => {
      const { fix, roundId } = await open();
      await prisma.order.update({ where: { id: fix.orderId }, data: { isOutOfZone: true } });
      const [a, b] = await readyCount(fix, 2);
      await tap(a, roundId);
      await tap(b, roundId);

      await closer().close(roundId, 'CLOSE');

      const round = await prisma.dispatchRound.findUniqueOrThrow({ where: { id: roundId } });
      expect(round).toMatchObject({
        status: 'EXPIRED',
        reason: 'Driver READY tidak cukup untuk order luar zona',
      });
      expect((await order(fix.orderId)).driverId).toBeNull();
    });

    it('driver READY cukup (3 driver, sisa 2): boleh ditetapkan', async () => {
      const { fix, roundId } = await open();
      await prisma.order.update({ where: { id: fix.orderId }, data: { isOutOfZone: true } });
      const [a] = await readyCount(fix, 3);
      await tap(a, roundId);

      await closer().close(roundId, 'CLOSE');

      expect((await order(fix.orderId)).driverId).toBe(a?.id);
    });
  });

  describe('realtime', () => {
    it('dashboard menerima urutan event dispatch; COORDINATOR hanya event driver', async () => {
      const admin = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
      const coordinator = await createUserAndLogin(app, prisma, { role: Role.COORDINATOR });
      const asAdmin: Listener = await connectListener(baseUrl, admin.session.accessToken);
      const asCoordinator: Listener = await connectListener(
        baseUrl,
        coordinator.session.accessToken,
      );
      try {
        const fix = await setupDispatch(app, prisma);
        await dispatchOrder(app, fix.fx.auth, fix.orderId).expect(200);
        const round = await prisma.dispatchRound.findFirstOrThrow({
          where: { orderId: fix.orderId },
        });
        const driver = await readyDriver(prisma, fix.zones.A);
        await tap(driver, round.id);
        await closer().close(round.id, 'CLOSE');
        await asAdmin.waitUntil(
          (e) =>
            e.name === 'order.status_changed' && (e.payload as { to: string }).to === 'ASSIGNED',
        );

        expect(asAdmin.names()).toEqual(
          expect.arrayContaining([
            'dispatch.round_opened',
            'dispatch.interest_added',
            'dispatch.assigned',
            'driver.status_changed',
          ]),
        );
        const assigned = asAdmin.events.find((e) => e.name === 'dispatch.assigned')?.payload;
        expect(assigned).toEqual({ orderId: fix.orderId, driverId: driver.id, decidedBy: 'BOT' });
        const statuses = asAdmin.events
          .filter((e) => e.name === 'order.status_changed')
          .map((e) => e.payload);
        expect(statuses).toContainEqual({
          orderId: fix.orderId,
          from: 'CONFIRMED',
          to: 'WAITING_DRIVER',
          actor: null,
        });
        expect(statuses).toContainEqual({
          orderId: fix.orderId,
          from: 'WAITING_DRIVER',
          to: 'ASSIGNED',
          actor: null,
        });
        expect(asCoordinator.names().every((n) => n.startsWith('driver.'))).toBe(true);
      } finally {
        asAdmin.socket.close();
        asCoordinator.socket.close();
      }
    });
  });

  it('driver tanpa akun Telegram tidak pernah menjadi kandidat', async () => {
    const { fix, roundId } = await open();
    const ghost = await createDriver(prisma, {
      accountStatus: 'ACTIVE',
      workStatus: 'READY',
      zoneId: fix.zones.A,
      readySince: new Date(),
    });
    await prisma.dispatchInterest.create({
      data: { roundId, driverId: ghost.id, zoneIdAtTap: fix.zones.A },
    });

    await closer().close(roundId, 'CLOSE');

    expect((await order(fix.orderId)).driverId).toBeNull();
  });
});
