import { INestApplication } from '@nestjs/common';
import { Driver } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { localMinutesOfDay } from '../src/modules/service-hours/service-hours.rules';
import { httpServer } from './helpers/create-test-app';
import { manualCall, readyDriver, setupManual } from './helpers/dispatch-fixtures';
import { useE2eApp } from './helpers/e2e-app';
import { createDriver, createZone } from './helpers/factories';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';
import { callbackUpdate, sendUpdate } from './helpers/telegram-updates';

const MINUTES_AFTER_MIDNIGHT = 60;

/** Membuat layanan tutup saat ini juga, di jam berapa pun tes dijalankan. */
async function closeServiceNow(prisma: PrismaService): Promise<void> {
  const early = localMinutesOfDay(new Date(), 'Asia/Jakarta') < MINUTES_AFTER_MIDNIGHT;
  const [openAt, closeAt] = early ? ['23:00', '23:30'] : ['00:00', '00:01'];
  await prisma.appSetting.createMany({
    data: [
      { key: 'service.openAt', value: openAt },
      { key: 'service.closeAt', value: closeAt },
    ],
    skipDuplicates: true,
  });
  await prisma.appSetting.updateMany({ where: { key: 'service.openAt' }, data: { value: openAt } });
  await prisma.appSetting.updateMany({
    where: { key: 'service.closeAt' },
    data: { value: closeAt },
  });
}

describe('Jam layanan: ON ditolak saat tutup dan driver tidak kembali READY (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let fake: FakeTelegram;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
    fake = fakeTelegramOf(context.app);
  });
  beforeEach(() => fake.reset());

  const press = (data: string, driver: Driver): Promise<void> =>
    sendUpdate(app, callbackUpdate(data, Number(driver.telegramUserId)));
  const row = (id: string): Promise<Driver> => prisma.driver.findUniqueOrThrow({ where: { id } });
  const lastEditText = (): string =>
    String((fake.callsTo('editMessageText').at(-1)?.payload as { text?: string })?.text);

  describe('tombol ON', () => {
    async function offDriver(): Promise<{ driver: Driver; code: string }> {
      const zone = await createZone(prisma, 'A');
      const driver = await createDriver(prisma, {
        accountStatus: 'ACTIVE',
        workStatus: 'OFF',
        telegramUserId: 7_500n,
      });
      return { driver, code: zone.code };
    }

    it('di luar jam layanan ditolak dengan jam buka; driver tetap OFF', async () => {
      await closeServiceNow(prisma);
      const { driver, code } = await offDriver();

      await press(`on:${code}`, driver);

      expect((await row(driver.id)).workStatus).toBe('OFF');
      expect(lastEditText()).toContain('Layanan sedang tutup');
      expect(lastEditText()).toMatch(/\d\d:\d\d–\d\d:\d\d/);
    });

    it('selama jam layanan berhasil', async () => {
      const { driver, code } = await offDriver();

      await press(`on:${code}`, driver);

      expect((await row(driver.id)).workStatus).toBe('READY');
    });

    it('pindah zona oleh driver yang sudah READY tidak diblokir jam tutup', async () => {
      const zoneA = await createZone(prisma, 'A');
      const zoneB = await createZone(prisma, 'B');
      const driver = await readyDriver(prisma, zoneA.id);
      await closeServiceNow(prisma);

      await press(`zn:${zoneB.code}`, driver);

      expect(await row(driver.id)).toMatchObject({ workStatus: 'READY', zoneId: zoneB.id });
    });
  });

  describe('aksi lain saat layanan tutup', () => {
    it('OFF dan istirahat tetap boleh (hanya ON yang diblokir)', async () => {
      const zone = await createZone(prisma, 'A');
      const driver = await readyDriver(prisma, zone.id);
      await closeServiceNow(prisma);

      await press('brk', driver);
      expect((await row(driver.id)).workStatus).toBe('BREAK');
      await press('off', driver);

      expect((await row(driver.id)).workStatus).toBe('OFF');
    });

    it('menjawab "Ya, masih standby" dari UNRESPONSIVE saat tutup tidak memulihkan ke READY', async () => {
      const zone = await createZone(prisma, 'A');
      const driver = await createDriver(prisma, {
        accountStatus: 'ACTIVE',
        workStatus: 'UNRESPONSIVE',
        zoneId: zone.id,
        telegramUserId: 7_600n,
      });
      await closeServiceNow(prisma);

      await press('idl', driver);

      expect((await row(driver.id)).workStatus).toBe('UNRESPONSIVE');
    });
  });

  describe('driver yang dilepas setelah jam tutup', () => {
    async function assigned(): Promise<{
      orderId: string;
      driver: Driver;
      auth: string;
      fix: Awaited<ReturnType<typeof setupManual>>;
    }> {
      const fix = await setupManual(app, prisma);
      const driver = await readyDriver(prisma, fix.fix.zones.A);
      await manualCall(app, fix.admin, fix.fix.orderId, 'assign', {
        driverId: driver.id,
        reason: 'awal',
      }).expect(200);
      return { orderId: fix.fix.orderId, driver, auth: fix.admin.auth, fix };
    }
    const walk = async (orderId: string, driver: Driver): Promise<void> => {
      for (const step of ['otw', 'pick', 'done']) await press(`st:${orderId}:${step}`, driver);
    };

    it('menyelesaikan order selama layanan buka → READY di zonanya', async () => {
      const held = await assigned();

      await walk(held.orderId, held.driver);

      expect(await row(held.driver.id)).toMatchObject({
        workStatus: 'READY',
        zoneId: held.driver.zoneId,
      });
    });

    it('menyelesaikan order setelah tutup → OFF, tidak kembali menunggu order', async () => {
      const held = await assigned();
      await closeServiceNow(prisma);

      await walk(held.orderId, held.driver);

      expect(await row(held.driver.id)).toMatchObject({ workStatus: 'OFF', readySince: null });
    });

    it('admin membatalkan order setelah tutup → driver OFF', async () => {
      const held = await assigned();
      await closeServiceNow(prisma);

      await request(httpServer(app))
        .post(`/api/v1/orders/${held.orderId}/cancel`)
        .set('Authorization', held.auth)
        .send({ reason: 'Customer batal' })
        .expect(200);

      expect((await row(held.driver.id)).workStatus).toBe('OFF');
    });

    it('driver membatalkan lewat bot setelah tutup → driver OFF, order tetap dicarikan driver lain', async () => {
      const held = await assigned();
      await closeServiceNow(prisma);

      await press(`cxl:${held.orderId}:bike`, held.driver);

      expect((await row(held.driver.id)).workStatus).toBe('OFF');
    });

    it('ganti driver setelah tutup → driver lama OFF, driver baru memegang order', async () => {
      const held = await assigned();
      const next = await readyDriver(prisma, held.fix.fix.zones.A, { name: 'Pengganti' });
      await closeServiceNow(prisma);

      await manualCall(app, held.fix.admin, held.orderId, 'reassign', {
        driverId: next.id,
        reason: 'motor mogok',
      }).expect(200);

      expect((await row(held.driver.id)).workStatus).toBe('OFF');
      expect((await row(next.id)).workStatus).toBe('BUSY');
    });
  });
});
