import { INestApplication } from '@nestjs/common';
import { Driver, DriverAccountStatus, DriverWorkStatus, Role } from '@prisma/client';
import request from 'supertest';
import { DriverWorkService } from '../src/modules/drivers/driver-work.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { httpServer } from './helpers/create-test-app';
import { useE2eApp } from './helpers/e2e-app';
import { createDriver, createUserAndLogin, createZone } from './helpers/factories';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';
import { Listener, connectListener, listenOnRandomPort } from './helpers/realtime-client';
import { callbackUpdate, commandUpdate, sendUpdate } from './helpers/telegram-updates';

const TG = 5001;

describe('Bot driver: status kerja (e2e)', () => {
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

  const press = (data: string, from = TG): Promise<void> =>
    sendUpdate(app, callbackUpdate(data, from));
  const row = (id: string): Promise<Driver> => prisma.driver.findUniqueOrThrow({ where: { id } });
  const lastEdit = (): string => {
    const text = fake.callsTo('editMessageText').at(-1)?.payload.text;
    return typeof text === 'string' ? text : '';
  };

  async function activeDriver(
    overrides: {
      workStatus?: DriverWorkStatus;
      zoneCode?: string;
      accountStatus?: DriverAccountStatus;
      readySince?: Date;
    } = {},
  ): Promise<{ driver: Driver; zones: { A: string; B: string } }> {
    const a = await createZone(prisma, 'A');
    const b = await createZone(prisma, 'B');
    const zoneId =
      overrides.zoneCode === 'B' ? b.id : overrides.zoneCode === 'A' ? a.id : undefined;
    const driver = await createDriver(prisma, {
      accountStatus: overrides.accountStatus ?? 'ACTIVE',
      telegramUserId: BigInt(TG),
      workStatus: overrides.workStatus,
      zoneId,
      readySince: overrides.readySince,
    });
    return { driver, zones: { A: a.id, B: b.id } };
  }

  describe('tombol ON / pindah zona / istirahat / OFF', () => {
    it('ON di zona A: READY, zona dan waktu siap tercatat, menu diperbarui', async () => {
      const { driver, zones } = await activeDriver();

      await press('on:A');

      expect(await row(driver.id)).toMatchObject({
        workStatus: 'READY',
        zoneId: zones.A,
        headingToZone: false,
      });
      expect((await row(driver.id)).readySince).not.toBeNull();
      expect((await row(driver.id)).lastActivityAt).not.toBeNull();
      expect(lastEdit()).toContain('Status: ON di Zona A');
      expect(lastEdit()).toContain('sekarang ON');
    });

    it('callback dijawab (answerCallbackQuery) lebih dulu sebelum pemrosesan lain', async () => {
      await activeDriver();

      await press('on:A');

      expect(fake.calls[0]?.method).toBe('answerCallbackQuery');
    });

    it('menekan ON dua kali idempoten: waktu siap tidak ter-reset, tidak ada galat', async () => {
      const { driver } = await activeDriver();
      await press('on:A');
      const first = (await row(driver.id)).readySince;

      await press('on:A');

      expect((await row(driver.id)).readySince).toEqual(first);
      expect((await row(driver.id)).workStatus).toBe('READY');
    });

    it('pindah zona menjaga waktu siap; istirahat menghentikannya dan menjaga zona; OFF mengosongkan zona', async () => {
      const { driver, zones } = await activeDriver({
        workStatus: 'READY',
        zoneCode: 'A',
        readySince: new Date(Date.now() - 600_000),
      });
      const since = (await row(driver.id)).readySince;

      await press('zn:B');
      expect(await row(driver.id)).toMatchObject({
        zoneId: zones.B,
        workStatus: 'READY',
        readySince: since,
      });

      await press('brk');
      expect(await row(driver.id)).toMatchObject({
        zoneId: zones.B,
        workStatus: 'BREAK',
        readySince: null,
      });
      expect(lastEdit()).toContain('Status: istirahat');

      await press('off');
      expect(await row(driver.id)).toMatchObject({
        zoneId: null,
        workStatus: 'OFF',
        readySince: null,
      });
    });

    it('dari BREAK atau UNRESPONSIVE, ON membuat READY kembali', async () => {
      const { driver } = await activeDriver({ workStatus: 'UNRESPONSIVE', zoneCode: 'A' });

      await press('on:B');

      expect((await row(driver.id)).workStatus).toBe('READY');
    });

    it('driver BUSY menolak semua tombol dan statusnya tidak berubah', async () => {
      const { driver, zones } = await activeDriver({ workStatus: 'BUSY', zoneCode: 'A' });

      for (const data of ['off', 'brk', 'on:B', 'zn:B']) await press(data);

      expect(await row(driver.id)).toMatchObject({ workStatus: 'BUSY', zoneId: zones.A });
      expect(lastEdit()).toContain('sedang mengantar order');
    });

    it('istirahat saat OFF ditolak dengan petunjuk memilih zona', async () => {
      const { driver } = await activeDriver();

      await press('brk');

      expect((await row(driver.id)).workStatus).toBe('OFF');
      expect(lastEdit()).toContain('hanya bisa saat Anda sedang ON');
    });
  });

  describe('penjagaan', () => {
    it.each(['LINKED', 'SUSPENDED', 'PENDING_ACTIVATION', 'INACTIVE', 'ON_LEAVE'] as const)(
      'driver %s tidak bisa memakai tombol',
      async (accountStatus) => {
        const { driver } = await activeDriver({ accountStatus });

        await press('on:A');

        expect((await row(driver.id)).workStatus).toBe('OFF');
        expect(fake.callsTo('editMessageText')).toHaveLength(0);
        expect(fake.texts().at(-1)).toMatch(
          /menunggu diaktifkan|belum tertaut|ditangguhkan|cuti|tidak aktif/,
        );
      },
    );

    it('akun Telegram yang tidak dikenal tidak bisa menekan tombol apa pun', async () => {
      const { driver } = await activeDriver();

      await press('on:A', 99999);

      expect((await row(driver.id)).workStatus).toBe('OFF');
      expect(fake.texts().at(-1)).toContain('belum tertaut');
    });

    it.each(['xyz', 'on:', 'on:a', 'amb:123', 'on:A:B', '../../etc'])(
      'data tombol aneh %j: dijawab peringatan, tidak ada perubahan',
      async (data) => {
        const { driver } = await activeDriver();

        await press(data);

        expect((await row(driver.id)).workStatus).toBe('OFF');
        const answer = fake.callsTo('answerCallbackQuery').at(-1)?.payload;
        expect(answer).toMatchObject({ show_alert: true });
      },
    );

    it('zona yang tidak ada → menu dengan catatan, status tidak berubah', async () => {
      const { driver } = await activeDriver();

      await press('on:ZZZ');

      expect((await row(driver.id)).workStatus).toBe('OFF');
      expect(lastEdit()).toContain('Zona tidak ditemukan');
    });

    it('perintah dari grup diabaikan sepenuhnya', async () => {
      await activeDriver();

      await sendUpdate(app, commandUpdate('/menu', TG, 'group'));
      await sendUpdate(app, commandUpdate('/start', TG, 'group'));

      expect(fake.calls).toHaveLength(0);
    });

    it('teks bebas dan perintah tak dikenal mendapat petunjuk, bukan galat', async () => {
      await activeDriver();

      await sendUpdate(app, commandUpdate('halo bot', TG));
      await sendUpdate(app, commandUpdate('/apa', TG));

      expect(fake.texts()).toEqual([
        expect.stringContaining('Perintah tidak dikenal'),
        expect.stringContaining('Perintah tidak dikenal'),
      ]);
    });

    it('/bantuan dan /start tanpa kode untuk akun tak dikenal', async () => {
      await sendUpdate(app, commandUpdate('/bantuan', 123));
      await sendUpdate(app, commandUpdate('/start', 123));

      expect(fake.texts()[0]).toContain('/menu');
      expect(fake.texts()[1]).toContain('belum tertaut');
    });

    it('tombol yang hasilnya tidak mengubah teks (Telegram menolak edit) bukan galat dan tidak menandai bot bermasalah', async () => {
      await activeDriver();
      fake.failNext(3, 400, 'editMessageText', 'Bad Request: message is not modified');

      await press('off');
      await press('off');
      await press('off');

      const health = (await request(httpServer(app)).get('/health').expect(200)).body as {
        info: { telegram: { bot: string } };
      };
      expect(health.info.telegram.bot).toBe('healthy');
    });
  });

  describe('perubahan serentak dan realtime', () => {
    it('baris driver yang basi ditolak (CHANGED) dan tidak menimpa perubahan lain', async () => {
      const { driver } = await activeDriver();
      const stale = await prisma.driver.findUniqueOrThrow({
        where: { id: driver.id },
        include: { zone: true },
      });
      await prisma.driver.update({ where: { id: driver.id }, data: { workStatus: 'BUSY' } });
      const zone = await createZone(prisma, 'A');

      const outcome = await app
        .get(DriverWorkService)
        .apply(stale, { type: 'GO_ON', zoneId: zone.id });

      expect(outcome).toEqual({ ok: false, reason: 'CHANGED' });
      expect((await row(driver.id)).workStatus).toBe('BUSY');
    });

    it('service menolak driver non-ACTIVE sendiri (lapisan kedua di balik pemeriksaan bot)', async () => {
      const { driver } = await activeDriver({ accountStatus: 'SUSPENDED' });
      const row = await prisma.driver.findUniqueOrThrow({
        where: { id: driver.id },
        include: { zone: true },
      });
      const zone = await createZone(prisma, 'A');

      const outcome = await app
        .get(DriverWorkService)
        .apply(row, { type: 'GO_ON', zoneId: zone.id });

      expect(outcome).toEqual({ ok: false, reason: 'NOT_ACTIVE' });
      expect((await prisma.driver.findUniqueOrThrow({ where: { id: driver.id } })).workStatus).toBe(
        'OFF',
      );
    });

    it('dashboard menerima driver.status_changed dari tombol bot, tanpa nomor telepon', async () => {
      const owner = await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });
      const { driver, zones } = await activeDriver();
      const listener: Listener = await connectListener(baseUrl, owner.session.accessToken);

      try {
        await press('on:A');
        await listener.waitForCount(1);

        expect(listener.events[0]).toMatchObject({
          name: 'driver.status_changed',
          payload: { driverId: driver.id, workStatus: 'READY', zoneId: zones.A },
        });
        expect(JSON.stringify(listener.events)).not.toMatch(/"phone"|62812/);
      } finally {
        listener.socket.close();
      }
    });

    it('perubahan yang ditolak tidak mengirim event', async () => {
      const owner = await createUserAndLogin(app, prisma, { username: 'owner', role: Role.OWNER });
      await activeDriver({ workStatus: 'BUSY', zoneCode: 'A' });
      const listener = await connectListener(baseUrl, owner.session.accessToken);

      try {
        await press('off');
        await press('brk');
        await new Promise((resolve) => setTimeout(resolve, 150));

        expect(listener.events).toEqual([]);
      } finally {
        listener.socket.close();
      }
    });
  });
});
