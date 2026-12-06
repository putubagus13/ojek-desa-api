import { INestApplication } from '@nestjs/common';
import { Driver, Role } from '@prisma/client';
import { DispatchCloseService } from '../src/modules/dispatch/dispatch-close.service';
import { DispatchRoundService } from '../src/modules/dispatch/dispatch-round.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { DispatchFixture, openRoundFor, readyDriver } from './helpers/dispatch-fixtures';
import { useE2eApp } from './helpers/e2e-app';
import { createUserAndLogin } from './helpers/factories';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';
import { Listener, connectListener, listenOnRandomPort } from './helpers/realtime-client';
import { callbackUpdate, commandUpdate, sendUpdate } from './helpers/telegram-updates';

const GROUP_ID = -1009999999999;

describe('Bot: tombol status order oleh driver (e2e)', () => {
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

  const press = (data: string, driver: Driver): Promise<void> =>
    sendUpdate(app, callbackUpdate(data, Number(driver.telegramUserId)));
  const orderRow = (id: string): ReturnType<typeof prisma.order.findUniqueOrThrow> =>
    prisma.order.findUniqueOrThrow({ where: { id } });
  const driverRow = (id: string): Promise<Driver> =>
    prisma.driver.findUniqueOrThrow({ where: { id } });
  const events = (
    orderId: string,
  ): Promise<
    { toStatus: string; actorType: string; actorId: string | null; note: string | null }[]
  > => prisma.orderEvent.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' } });
  const lastEdit = (): {
    text: string;
    reply_markup: { inline_keyboard: { text: string; callback_data: string }[][] };
  } => fake.callsTo('editMessageText').at(-1)?.payload as never;
  const labels = (): string[] =>
    lastEdit()
      .reply_markup.inline_keyboard.flat()
      .map((b) => b.text);

  /** Order yang sudah ditetapkan ke satu driver lewat dispatch sungguhan. */
  async function assigned(extra: object = {}): Promise<{ fix: DispatchFixture; driver: Driver }> {
    const { fix, roundId } = await openRoundFor(app, prisma, extra);
    const driver = await readyDriver(prisma, fix.zones.A, { name: 'Made' });
    await app.get(DispatchRoundService).recordInterest(driver.id, roundId);
    await app.get(DispatchCloseService).close(roundId, 'CLOSE');
    fake.reset();
    return { fix, driver };
  }

  describe('OTW → JEMPUT → SELESAI', () => {
    it('menjalankan seluruh alur: status, riwayat, tombol, dan driver kembali READY di zonanya', async () => {
      const { fix, driver } = await assigned();

      await press(`st:${fix.orderId}:otw`, driver);
      expect((await orderRow(fix.orderId)).status).toBe('HEADING_PICKUP');
      expect(lastEdit().text).toContain('OTW menuju titik jemput');
      expect(labels()).toEqual(expect.arrayContaining(['📍 Sudah JEMPUT']));

      await press(`st:${fix.orderId}:pick`, driver);
      expect((await orderRow(fix.orderId)).status).toBe('ON_TRIP');
      expect(labels()).toEqual(['✅ SELESAI']);

      await press(`st:${fix.orderId}:done`, driver);
      expect(await orderRow(fix.orderId)).toMatchObject({
        status: 'COMPLETED',
        driverId: driver.id,
      });
      expect(await driverRow(driver.id)).toMatchObject({
        workStatus: 'READY',
        zoneId: fix.zones.A,
      });
      expect((await driverRow(driver.id)).readySince).not.toBeNull();
      expect(lastEdit().reply_markup.inline_keyboard).toEqual([]);

      const trail = (await events(fix.orderId)).slice(-3);
      expect(trail.map((e) => e.toStatus)).toEqual(['HEADING_PICKUP', 'ON_TRIP', 'COMPLETED']);
      expect(trail.every((e) => e.actorType === 'DRIVER' && e.actorId === driver.id)).toBe(true);
    });

    it('setelah SELESAI bot menawarkan tetap di zona, pindah zona, atau OFF', async () => {
      const { fix, driver } = await assigned();
      for (const step of ['otw', 'pick', 'done']) await press(`st:${fix.orderId}:${step}`, driver);

      const offer = fake.callsTo('sendMessage').at(-1)?.payload as {
        text: string;
        reply_markup: { inline_keyboard: { callback_data: string }[][] };
      };

      expect(offer.text).toContain('selesai');
      expect(offer.text).toContain('Masih standby di Zona A');
      expect(offer.reply_markup.inline_keyboard.flat().map((b) => b.callback_data)).toEqual(
        expect.arrayContaining(['stay:A', 'zn:B', 'zn:C', 'off']),
      );
    });

    it('tombol "tetap di zona" idempoten dan "pindah zona" memindahkan driver yang READY', async () => {
      const { fix, driver } = await assigned();
      for (const step of ['otw', 'pick', 'done']) await press(`st:${fix.orderId}:${step}`, driver);
      const since = (await driverRow(driver.id)).readySince;

      await press('stay:A', driver);
      expect(await driverRow(driver.id)).toMatchObject({
        workStatus: 'READY',
        zoneId: fix.zones.A,
        readySince: since,
      });

      await press('zn:B', driver);
      expect((await driverRow(driver.id)).zoneId).toBe(fix.zones.B);
    });

    it('menekan tombol yang sama dua kali tidak menggandakan riwayat', async () => {
      const { fix, driver } = await assigned();

      await press(`st:${fix.orderId}:otw`, driver);
      await press(`st:${fix.orderId}:otw`, driver);

      expect(
        (await events(fix.orderId)).filter((e) => e.toStatus === 'HEADING_PICKUP'),
      ).toHaveLength(1);
    });

    it('melompati langkah (JEMPUT sebelum OTW, SELESAI sebelum JEMPUT) ditolak dan pesan disegarkan', async () => {
      const { fix, driver } = await assigned();

      await press(`st:${fix.orderId}:pick`, driver);
      expect((await orderRow(fix.orderId)).status).toBe('ASSIGNED');
      expect(lastEdit().text).toContain('sudah tidak berlaku');
      expect(lastEdit().text).toContain('Tekan OTW');

      await press(`st:${fix.orderId}:done`, driver);
      expect((await orderRow(fix.orderId)).status).toBe('ASSIGNED');
      expect((await driverRow(driver.id)).workStatus).toBe('BUSY');
    });

    it('driver lain tidak bisa menjalankan langkah order ini', async () => {
      const { fix } = await assigned();
      const stranger = await readyDriver(prisma, fix.zones.A);

      await press(`st:${fix.orderId}:otw`, stranger);

      expect((await orderRow(fix.orderId)).status).toBe('ASSIGNED');
      expect(lastEdit().text).toContain('bukan milik Anda');
      expect((await driverRow(stranger.id)).workStatus).toBe('READY');
    });

    it('order yang sudah dibatalkan admin: tombol lama tidak menghidupkannya kembali', async () => {
      const { fix, driver } = await assigned();
      await prisma.order.update({ where: { id: fix.orderId }, data: { status: 'CANCELLED' } });

      await press(`st:${fix.orderId}:otw`, driver);

      expect((await orderRow(fix.orderId)).status).toBe('CANCELLED');
    });

    it('dashboard menerima order.status_changed dengan nama driver sebagai pelaku', async () => {
      const { fix, driver } = await assigned();
      const admin = await createUserAndLogin(app, prisma, { role: Role.ADMIN });
      const listener: Listener = await connectListener(baseUrl, admin.session.accessToken);
      try {
        await press(`st:${fix.orderId}:otw`, driver);
        await listener.waitUntil((e) => e.name === 'order.status_changed');

        expect(listener.events.find((e) => e.name === 'order.status_changed')?.payload).toEqual({
          orderId: fix.orderId,
          from: 'ASSIGNED',
          to: 'HEADING_PICKUP',
          actor: { id: driver.id, name: 'Made' },
        });
      } finally {
        listener.socket.close();
      }
    });
  });

  describe('batal oleh driver', () => {
    it('sebelum OTW: order kembali mencari driver dengan ronde baru, driver READY lagi tetapi dikecualikan', async () => {
      const { fix, driver } = await assigned();

      await press(`cxl:${fix.orderId}:bike`, driver);

      expect(await orderRow(fix.orderId)).toMatchObject({
        status: 'WAITING_DRIVER',
        driverId: null,
      });
      expect(await driverRow(driver.id)).toMatchObject({
        workStatus: 'READY',
        zoneId: fix.zones.A,
      });
      const trail = await events(fix.orderId);
      expect(trail.find((e) => e.actorType === 'DRIVER')?.note).toContain('motor bermasalah');
      const rounds = await prisma.dispatchRound.findMany({
        where: { orderId: fix.orderId },
        orderBy: { opensAt: 'asc' },
      });
      expect(rounds.map((r) => r.status)).toEqual(['CLOSED', 'OPEN']);
      expect(fake.callsTo('sendMessage').some((c) => c.payload.chat_id === GROUP_ID)).toBe(true);
      expect(lastEdit().text).toContain('Anda membatalkan order #001');

      const reopened = rounds[1]?.id ?? '';
      expect(await app.get(DispatchRoundService).recordInterest(driver.id, reopened)).toEqual({
        status: 'EXCLUDED',
      });
    });

    it('setelah OTW masih boleh batal; setelah JEMPUT (ON_TRIP) ditolak walau datanya dipalsukan', async () => {
      const { fix, driver } = await assigned();
      await press(`st:${fix.orderId}:otw`, driver);
      await press(`st:${fix.orderId}:pick`, driver);

      await press(`cxl:${fix.orderId}:other`, driver);

      expect(await orderRow(fix.orderId)).toMatchObject({ status: 'ON_TRIP', driverId: driver.id });
      expect((await driverRow(driver.id)).workStatus).toBe('BUSY');
    });

    it('ronde baru gagal diposting: order tampil NO_DRIVER, bukan menggantung', async () => {
      const { fix, driver } = await assigned();
      fake.failNext(1, 500, 'sendMessage');

      await press(`cxl:${fix.orderId}:ill`, driver);

      expect(await orderRow(fix.orderId)).toMatchObject({
        status: 'WAITING_DRIVER',
        driverId: null,
      });
      const last = (
        await prisma.dispatchRound.findMany({
          where: { orderId: fix.orderId },
          orderBy: { opensAt: 'asc' },
        })
      ).at(-1);
      expect(last).toMatchObject({ status: 'EXPIRED', attempt: 2 });
    });

    it('driver lain tidak bisa membatalkan order orang lain', async () => {
      const { fix } = await assigned();
      const stranger = await readyDriver(prisma, fix.zones.A);

      await press(`cxl:${fix.orderId}:bike`, stranger);

      expect(await orderRow(fix.orderId)).toMatchObject({ status: 'ASSIGNED' });
    });
  });

  describe('/order', () => {
    it('menampilkan order berjalan dengan tombol dan ringkasan hari ini', async () => {
      const { driver } = await assigned({ customer: { phone: '081234567890', name: 'Sari Dewi' } });

      await sendUpdate(app, commandUpdate('/order', Number(driver.telegramUserId)));

      const reply = fake.callsTo('sendMessage').at(-1)?.payload as {
        text: string;
        reply_markup: { inline_keyboard: unknown[][] };
      };
      expect(reply.text).toContain('Sari Dewi · 0812-3456-7890');
      expect(reply.text).toContain('Hari ini: 0 order selesai');
      expect(reply.reply_markup.inline_keyboard.length).toBeGreaterThan(0);
    });

    it('tanpa order berjalan: memberi tahu dan menghitung order selesai hari ini', async () => {
      const { fix, driver } = await assigned();
      for (const step of ['otw', 'pick', 'done']) await press(`st:${fix.orderId}:${step}`, driver);
      fake.reset();

      await sendUpdate(app, commandUpdate('/order', Number(driver.telegramUserId)));

      const text = fake.texts().at(-1) ?? '';
      expect(text).toContain('tidak punya order berjalan');
      expect(text).toContain('Hari ini: 1 order selesai');
    });
  });
});
