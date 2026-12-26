import { INestApplication } from '@nestjs/common';
import { Driver, Role } from '@prisma/client';
import { DispatchCloseService } from '../src/modules/dispatch/dispatch-close.service';
import { DispatchRoundService } from '../src/modules/dispatch/dispatch-round.service';
import { localDateKey } from '../src/modules/orders/order-code';
import { PrismaService } from '../src/prisma/prisma.service';
import { DispatchFixture, openRoundFor, readyDriver } from './helpers/dispatch-fixtures';
import { useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin } from './helpers/factories';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';

const GROUP_ID = -1009999999999;

describe('Dispatch otomatis: urutan pemenang dan pesan (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let fake: FakeTelegram;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
    fake = fakeTelegramOf(context.app);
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

  describe('penetapan', () => {
    it('satu peminat (penetapan cepat): order ASSIGNED, driver BUSY, ronde CLOSED oleh BOT, riwayat dicatat', async () => {
      const { fix, roundId } = await open();
      const driver = await readyDriver(prisma, fix.zones.A, { name: 'Made' });
      await tap(driver, roundId);

      await closer().close(roundId, 'FAST');

      expect(await order(fix.orderId)).toMatchObject({ status: 'ASSIGNED', driverId: driver.id });
      expect(await driverRow(driver.id)).toMatchObject({ workStatus: 'BUSY', readySince: null });
      expect(
        await prisma.dispatchRound.findUniqueOrThrow({ where: { id: roundId } }),
      ).toMatchObject({
        status: 'CLOSED',
        winnerDriverId: driver.id,
        decidedBy: 'BOT',
      });
      expect(await resultOf(roundId, driver.id)).toBe('WON');
      const last = (
        await prisma.orderEvent.findMany({
          where: { orderId: fix.orderId },
          orderBy: { createdAt: 'asc' },
        })
      ).at(-1);
      expect(last).toMatchObject({
        fromStatus: 'WAITING_DRIVER',
        toStatus: 'ASSIGNED',
        actorType: 'BOT',
      });
      expect(last?.note).toContain('Made');
    });

    it('pesan grup diubah tanpa tombol dan tanpa data customer; pemenang menerima DM rinci dengan tombol OTW', async () => {
      const { fix, roundId } = await open({
        customer: { phone: '081234567890', name: 'Sari Dewi' },
        note: 'Bawa kantong',
      });
      const driver = await readyDriver(prisma, fix.zones.A, { name: 'Made' });
      await tap(driver, roundId);
      fake.reset();

      await closer().close(roundId, 'CLOSE');

      const edit = fake.callsTo('editMessageText')[0]?.payload as {
        chat_id: number;
        message_id: number;
        text: string;
        reply_markup: { inline_keyboard: unknown[] };
      };
      expect(edit).toMatchObject({ chat_id: GROUP_ID, message_id: 1 });
      expect(edit.text).toBe(`✅ #001 → Made (${driver.plate})`);
      expect(edit.reply_markup.inline_keyboard).toEqual([]);
      const dm = fake
        .callsTo('sendMessage')
        .find((c) => c.payload.chat_id === Number(driver.telegramUserId))?.payload as {
        text: string;
        reply_markup: { inline_keyboard: { callback_data: string }[][] };
      };
      expect(dm.text).toContain('Sari Dewi · 0812-3456-7890');
      expect(dm.text).toContain('Catatan: Bawa kantong');
      expect(dm.reply_markup.inline_keyboard.flat()[0]?.callback_data).toBe(
        `st:${fix.orderId}:otw`,
      );
      expect(fake.texts().filter((t) => t.includes('0812'))).toHaveLength(1);
    });

    it('order berpin: DM pemenang memuat baris tombol peta di atas tombol OTW', async () => {
      const { fix, roundId } = await open();
      await prisma.order.update({
        where: { id: fix.orderId },
        data: {
          pickupLandmarkId: null,
          dropLandmarkId: null,
          pickupLat: -5.230958,
          pickupLng: 105.820786,
          dropLat: -5.241,
          dropLng: 105.83,
        },
      });
      const driver = await readyDriver(prisma, fix.zones.A, { name: 'Made' });
      await tap(driver, roundId);
      fake.reset();

      await closer().close(roundId, 'CLOSE');

      const dm = fake
        .callsTo('sendMessage')
        .find((c) => c.payload.chat_id === Number(driver.telegramUserId))?.payload as {
        reply_markup: {
          inline_keyboard: { text: string; url?: string; callback_data?: string }[][];
        };
      };
      expect(dm.reply_markup.inline_keyboard[0]).toEqual([
        {
          text: '📍 Buka titik jemput',
          url: 'https://www.google.com/maps/search/?api=1&query=-5.230958,105.820786',
        },
        {
          text: '📍 Buka titik tujuan',
          url: 'https://www.google.com/maps/search/?api=1&query=-5.241000,105.830000',
        },
      ]);
      expect(dm.reply_markup.inline_keyboard[1]?.[0]?.callback_data).toBe(`st:${fix.orderId}:otw`);
    });

    it('zona sama mengalahkan tetangga walau menekan belakangan; yang kalah diberi tahu alasannya', async () => {
      const { fix, roundId } = await open();
      const neighbor = await readyDriver(prisma, fix.zones.B, {
        name: 'Tetangga',
        waitingMinutes: 60,
      });
      const local = await readyDriver(prisma, fix.zones.A, { name: 'Lokal', waitingMinutes: 1 });
      await tap(neighbor, roundId);
      await tap(local, roundId);
      fake.reset();

      await closer().close(roundId, 'CLOSE');

      expect((await order(fix.orderId)).driverId).toBe(local.id);
      expect(await resultOf(roundId, neighbor.id)).toBe('LOST_ZONE');
      expect(dmsTo(neighbor.telegramUserId ?? 0n)[0]).toContain('lebih dekat ke zona jemput');
      expect((await driverRow(neighbor.id)).workStatus).toBe('READY');
    });

    it('zona tetangga mengalahkan zona jauh', async () => {
      const { fix, roundId } = await open();
      const far = await readyDriver(prisma, fix.zones.C);
      const near = await readyDriver(prisma, fix.zones.B);
      await tap(far, roundId);
      await tap(near, roundId);

      await closer().close(roundId, 'CLOSE');

      expect((await order(fix.orderId)).driverId).toBe(near.id);
    });

    it('zona sama: yang order hari ininya lebih sedikit menang, mengalahkan yang lebih lama menunggu', async () => {
      const { fix, roundId } = await open();
      const busyDay = await readyDriver(prisma, fix.zones.A, { name: 'Sibuk', waitingMinutes: 90 });
      const fresh = await readyDriver(prisma, fix.zones.A, { name: 'Segar', waitingMinutes: 2 });
      const customer = await prisma.customer.create({ data: { phone: '6281200000099' } });
      const key = localDateKey(
        new Date(),
        ((await prisma.appSetting.findUnique({ where: { key: 'app.timezone' } }))
          ?.value as string) ?? 'Asia/Makassar',
      );
      const admin = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
      await prisma.order.create({
        data: {
          code: `${key}-900`,
          dateKey: key,
          dailyNumber: 900,
          service: 'OJEK',
          status: 'COMPLETED',
          customerId: customer.id,
          pickupText: 'x',
          dropText: 'y',
          pickupZoneId: fix.zones.A,
          distanceMeters: 1000,
          fare: 5000,
          isOutOfZone: false,
          createdById: admin.user.id,
          driverId: busyDay.id,
        },
      });
      await tap(busyDay, roundId);
      await tap(fresh, roundId);

      await closer().close(roundId, 'CLOSE');

      expect((await order(fix.orderId)).driverId).toBe(fresh.id);
      expect(await resultOf(roundId, busyDay.id)).toBe('LOST_ORDERS');
    });

    it('order hari lain atau yang dibatalkan tidak dihitung "order hari ini"', async () => {
      const { fix, roundId } = await open();
      const a = await readyDriver(prisma, fix.zones.A, { name: 'A', waitingMinutes: 50 });
      const b = await readyDriver(prisma, fix.zones.A, { name: 'B', waitingMinutes: 10 });
      const customer = await prisma.customer.create({ data: { phone: '6281200000098' } });
      const admin = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
      const base = {
        service: 'OJEK' as const,
        customerId: customer.id,
        pickupText: 'x',
        dropText: 'y',
        pickupZoneId: fix.zones.A,
        distanceMeters: 1000,
        fare: 5000,
        isOutOfZone: false,
        createdById: admin.user.id,
        driverId: a.id,
      };
      await prisma.order.createMany({
        data: [
          { ...base, code: '200101-001', dateKey: '200101', dailyNumber: 1, status: 'COMPLETED' },
          { ...base, code: '200101-002', dateKey: '200101', dailyNumber: 2, status: 'COMPLETED' },
        ],
      });
      await tap(a, roundId);
      await tap(b, roundId);

      await closer().close(roundId, 'CLOSE');

      expect((await order(fix.orderId)).driverId).toBe(a.id);
      expect(await resultOf(roundId, b.id)).toBe('LOST_WAIT');
    });

    it('semua sama kecuali waktu tap: yang lebih cepat menekan menang (LOST_TIME)', async () => {
      const { fix, roundId } = await open();
      const first = await readyDriver(prisma, fix.zones.A);
      const second = await readyDriver(prisma, fix.zones.A);
      const same = new Date(Date.now() - 600_000);
      await prisma.driver.updateMany({
        where: { id: { in: [first.id, second.id] } },
        data: { readySince: same },
      });
      await tap(first, roundId);
      await new Promise((resolve) => setTimeout(resolve, 15));
      await tap(second, roundId);

      await closer().close(roundId, 'CLOSE');

      expect((await order(fix.orderId)).driverId).toBe(first.id);
      expect(await resultOf(roundId, second.id)).toBe('LOST_TIME');
    });
  });
});
