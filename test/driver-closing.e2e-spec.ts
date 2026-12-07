import { INestApplication } from '@nestjs/common';
import { Driver, DriverWorkStatus } from '@prisma/client';
import { DriverClosingService } from '../src/modules/drivers/driver-closing.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { useE2eApp } from './helpers/e2e-app';
import { createDriver, createZone } from './helpers/factories';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';

/** Jam layanan bawaan 05:30–21:00 WIB; WIB = UTC+7. */
const wib = (clock: string, dayOffset = 0): Date => {
  const [h = 0, m = 0] = clock.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, 7 + dayOffset, h - 7, m));
};

describe('Job jam tutup layanan (FR-DRV-08) (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let fake: FakeTelegram;
  let zoneId: string;
  let telegramSequence = 0;
  useE2eApp(
    (context) => {
      app = context.app;
      prisma = context.prisma;
      fake = fakeTelegramOf(context.app);
    },
    { defaultServiceHours: true },
  );
  beforeEach(async () => {
    fake.reset();
    zoneId = (await createZone(prisma, 'A')).id;
  });

  const closing = (): DriverClosingService => app.get(DriverClosingService);
  const driverIn = (workStatus: DriverWorkStatus): Promise<Driver> => {
    telegramSequence += 1;
    const base = {
      accountStatus: 'ACTIVE' as const,
      workStatus,
      telegramUserId: BigInt(7_000 + telegramSequence),
    };
    if (workStatus === 'OFF') return createDriver(prisma, base);
    return createDriver(prisma, {
      ...base,
      zoneId,
      readySince: workStatus === 'READY' ? new Date() : null,
    });
  };
  const row = (id: string): Promise<Driver> => prisma.driver.findUniqueOrThrow({ where: { id } });
  const textsTo = (driver: Driver): string[] =>
    fake
      .callsTo('sendMessage')
      .map((c) => c.payload as { chat_id: number; text: string })
      .filter((p) => p.chat_id === Number(driver.telegramUserId))
      .map((p) => p.text);

  describe('pengingat 15 menit sebelum tutup', () => {
    it('mulai pukul 20:45: semua driver yang tidak OFF diingatkan, yang sedang mengantar diminta menyelesaikan order', async () => {
      const ready = await driverIn('READY');
      const brk = await driverIn('BREAK');
      const busy = await driverIn('BUSY');
      const off = await driverIn('OFF');

      expect(await closing().run(wib('20:44'))).toEqual({ reminded: 0, closed: 0 });
      expect(await closing().run(wib('20:45'))).toEqual({ reminded: 3, closed: 0 });

      expect(textsTo(ready)[0]).toContain('15 menit lagi');
      expect(textsTo(brk)[0]).toContain('15 menit lagi');
      expect(textsTo(busy)[0]).toContain('Selesaikan order');
      expect(textsTo(off)).toHaveLength(0);
    });

    it('sekali sehari: dijalankan berulang atau serentak tidak mengirim ganda; hari berikutnya kembali dikirim', async () => {
      const ready = await driverIn('READY');

      await Promise.all([closing().run(wib('20:50')), closing().run(wib('20:50'))]);
      await closing().run(wib('20:55'));
      expect(textsTo(ready)).toHaveLength(1);

      await closing().run(wib('20:50', 1));
      expect(textsTo(ready)).toHaveLength(2);
    });

    it('mengikuti jam tutup dari pengaturan', async () => {
      await prisma.appSetting.create({ data: { key: 'service.closeAt', value: '22:00' } });
      const ready = await driverIn('READY');

      expect(await closing().run(wib('20:50'))).toEqual({ reminded: 0, closed: 0 });
      expect(await closing().run(wib('21:50'))).toEqual({ reminded: 1, closed: 0 });
      expect(textsTo(ready)[0]).toContain('22:00');
    });
  });

  describe('penutupan pukul 21:00', () => {
    it('READY, BREAK, dan UNRESPONSIVE menjadi OFF tanpa zona dan diberi tahu; BUSY tidak disentuh', async () => {
      const ready = await driverIn('READY');
      const brk = await driverIn('BREAK');
      const lost = await driverIn('UNRESPONSIVE');
      const busy = await driverIn('BUSY');
      const off = await driverIn('OFF');

      expect(await closing().run(wib('21:00'))).toMatchObject({ closed: 3 });

      for (const driver of [ready, brk, lost]) {
        expect(await row(driver.id)).toMatchObject({
          workStatus: 'OFF',
          zoneId: null,
          readySince: null,
        });
        expect(textsTo(driver).at(-1)).toContain('otomatis OFF');
        expect(textsTo(driver).at(-1)).toContain('05:30');
      }
      expect((await row(busy.id)).workStatus).toBe('BUSY');
      expect(textsTo(off)).toHaveLength(0);
    });

    it('idempoten: putaran berikutnya tidak mengubah atau mengirim apa pun lagi', async () => {
      const ready = await driverIn('READY');
      await closing().run(wib('21:00'));
      const sent = fake.callsTo('sendMessage').length;

      expect(await closing().run(wib('21:01'))).toMatchObject({ closed: 0 });
      expect(await closing().run(wib('23:30'))).toMatchObject({ closed: 0 });

      expect(fake.callsTo('sendMessage')).toHaveLength(sent);
      expect((await row(ready.id)).workStatus).toBe('OFF');
    });

    it('API baru hidup setelah jam tutup: penutupan tetap menyusul (tanpa pengingat yang sudah lewat)', async () => {
      const ready = await driverIn('READY');

      expect(await closing().run(wib('22:30'))).toEqual({ reminded: 0, closed: 1 });
      expect((await row(ready.id)).workStatus).toBe('OFF');
    });

    it('dini hari atau siang hari tidak mengubah driver yang sedang ON', async () => {
      const ready = await driverIn('READY');

      expect(await closing().run(wib('00:30'))).toEqual({ reminded: 0, closed: 0 });
      expect(await closing().run(wib('12:00'))).toEqual({ reminded: 0, closed: 0 });
      expect((await row(ready.id)).workStatus).toBe('READY');
    });

    it('pesan gagal terkirim tidak menggagalkan penutupan', async () => {
      const ready = await driverIn('READY');
      fake.failNext(1, 500, 'sendMessage');

      expect(await closing().run(wib('21:00'))).toMatchObject({ closed: 1 });
      expect((await row(ready.id)).workStatus).toBe('OFF');
    });
  });
});
