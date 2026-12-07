import { INestApplication } from '@nestjs/common';
import { Driver } from '@prisma/client';
import { DriverIdleService } from '../src/modules/drivers/driver-idle.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { readyDriver } from './helpers/dispatch-fixtures';
import { useE2eApp } from './helpers/e2e-app';
import { createDriver, createZone } from './helpers/factories';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';
import { callbackUpdate, commandUpdate, sendUpdate } from './helpers/telegram-updates';

const MINUTE_MS = 60_000;

describe('Job "masih standby?" (FR-DRV-07) (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let fake: FakeTelegram;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
    fake = fakeTelegramOf(context.app);
  });
  beforeEach(() => fake.reset());

  const idle = (): DriverIdleService => app.get(DriverIdleService);
  const minutesFromNow = (m: number): Date => new Date(Date.now() + m * MINUTE_MS);
  const row = (id: string): Promise<Driver> => prisma.driver.findUniqueOrThrow({ where: { id } });
  const press = (data: string, driver: Driver): Promise<void> =>
    sendUpdate(app, callbackUpdate(data, Number(driver.telegramUserId)));
  const questions = (): { chat_id: number; text: string }[] =>
    fake
      .callsTo('sendMessage')
      .map((c) => c.payload as { chat_id: number; text: string })
      .filter((p) => p.text.startsWith('Masih standby?'));

  /** Driver READY yang terakhir aktif `idleMinutes` menit lalu. */
  async function idleDriver(idleMinutes: number): Promise<Driver> {
    const zone = await createZone(prisma, 'A');
    const driver = await readyDriver(prisma, zone.id);
    const last = new Date(Date.now() - idleMinutes * MINUTE_MS);
    return prisma.driver.update({
      where: { id: driver.id },
      data: { lastActivityAt: last, readySince: last },
    });
  }

  it('driver READY yang 120 menit tanpa aktivitas ditanya lewat DM dengan tombol Ya dan OFF', async () => {
    const driver = await idleDriver(121);

    const result = await idle().scan();

    expect(result).toEqual({ asked: 1, expired: 0 });
    expect((await row(driver.id)).idleAskedAt).not.toBeNull();
    expect(questions()).toHaveLength(1);
    expect(questions()[0]?.chat_id).toBe(Number(driver.telegramUserId));
    const keyboard = (
      fake.callsTo('sendMessage').at(-1)?.payload as {
        reply_markup: { inline_keyboard: { callback_data: string }[][] };
      }
    ).reply_markup;
    expect(keyboard.inline_keyboard.flat().map((b) => b.callback_data)).toEqual(['idl', 'off']);
  });

  it('belum waktunya, atau sudah ditanya: tidak ditanya lagi (satu DM saja, juga bila serentak)', async () => {
    const fresh = await idleDriver(30);
    expect(await idle().scan()).toEqual({ asked: 0, expired: 0 });
    await prisma.driver.update({
      where: { id: fresh.id },
      data: { lastActivityAt: new Date(Date.now() - 130 * MINUTE_MS) },
    });

    await Promise.all([idle().scan(), idle().scan()]);
    await idle().scan();

    expect(questions()).toHaveLength(1);
  });

  it.each(['OFF', 'BREAK', 'UNRESPONSIVE'] as const)(
    'driver %s tidak ditanya',
    async (workStatus) => {
      const zone = await createZone(prisma, 'A');
      await createDriver(prisma, {
        accountStatus: 'ACTIVE',
        workStatus,
        zoneId: zone.id,
        telegramUserId: 8_100n,
        lastActivityAt: new Date(Date.now() - 600 * MINUTE_MS),
      });

      expect(await idle().scan()).toEqual({ asked: 0, expired: 0 });
    },
  );

  it('driver tanpa akun Telegram tidak ditanya (tidak ada tujuan DM)', async () => {
    const zone = await createZone(prisma, 'A');
    const old = new Date(Date.now() - 600 * MINUTE_MS);
    await createDriver(prisma, {
      accountStatus: 'ACTIVE',
      workStatus: 'READY',
      zoneId: zone.id,
      readySince: old,
      lastActivityAt: old,
    });

    expect(await idle().scan()).toEqual({ asked: 0, expired: 0 });
  });

  it('tidak dijawab 10 menit → UNRESPONSIVE (zona tetap, tidak lagi menunggu) dan driver diberi tahu', async () => {
    const driver = await idleDriver(130);
    await idle().scan();

    expect(await idle().scan(minutesFromNow(9))).toEqual({ asked: 0, expired: 0 });
    expect(await idle().scan(minutesFromNow(11))).toEqual({ asked: 0, expired: 1 });

    expect(await row(driver.id)).toMatchObject({
      workStatus: 'UNRESPONSIVE',
      readySince: null,
      idleAskedAt: null,
      zoneId: driver.zoneId,
    });
    expect(fake.callsTo('sendMessage').at(-1)?.payload).toMatchObject({
      text: expect.stringContaining('tidak merespons') as string,
    });
    expect(await idle().scan(minutesFromNow(30))).toEqual({ asked: 0, expired: 0 });
  });

  it('menjawab "Ya": tetap READY, pertanyaan hilang, dan tidak ditandai tidak merespons kemudian', async () => {
    const driver = await idleDriver(130);
    await idle().scan();

    await press('idl', driver);

    const after = await row(driver.id);
    expect(after).toMatchObject({ workStatus: 'READY', idleAskedAt: null });
    expect(after.lastActivityAt?.getTime()).toBeGreaterThan(Date.now() - 10_000);
    expect(fake.callsTo('editMessageText').at(-1)?.payload).toMatchObject({
      text: expect.stringContaining('tetap ON') as string,
    });
    expect(await idle().scan(minutesFromNow(15))).toEqual({ asked: 0, expired: 0 });
  });

  it('menjawab OFF: driver OFF dan tidak diganggu lagi', async () => {
    const driver = await idleDriver(130);
    await idle().scan();

    await press('off', driver);

    expect(await row(driver.id)).toMatchObject({ workStatus: 'OFF', idleAskedAt: null });
    expect(await idle().scan(minutesFromNow(15))).toEqual({ asked: 0, expired: 0 });
  });

  it('membuka /menu setelah ditanya dihitung sebagai jawaban', async () => {
    const driver = await idleDriver(130);
    await idle().scan();

    await sendUpdate(app, commandUpdate('/menu', Number(driver.telegramUserId)));

    expect((await row(driver.id)).idleAskedAt).toBeNull();
    expect(await idle().scan(minutesFromNow(15))).toEqual({ asked: 0, expired: 0 });
  });

  it('menjawab terlambat dari UNRESPONSIVE: kembali READY di zonanya dengan waktu siap baru', async () => {
    const driver = await idleDriver(130);
    await idle().scan();
    await idle().scan(minutesFromNow(11));

    await press('idl', driver);

    const after = await row(driver.id);
    expect(after).toMatchObject({ workStatus: 'READY', zoneId: driver.zoneId });
    expect(after.readySince?.getTime()).toBeGreaterThan(Date.now() - 10_000);
  });

  it('DM pertanyaan gagal terkirim: driver tidak dihukum, ditanya lagi pada putaran berikutnya', async () => {
    const driver = await idleDriver(130);
    fake.failNext(1, 500, 'sendMessage');

    expect(await idle().scan()).toEqual({ asked: 0, expired: 0 });
    expect((await row(driver.id)).idleAskedAt).toBeNull();
    expect(await idle().scan(minutesFromNow(11))).toEqual({ asked: 1, expired: 0 });
    expect((await row(driver.id)).workStatus).toBe('READY');
  });

  it('batas dari pengaturan dihormati: idleCheckMin 10 menit', async () => {
    await prisma.appSetting.createMany({
      data: [
        { key: 'driver.idleCheckMin', value: 10 },
        { key: 'driver.idleAnswerMin', value: 2 },
      ],
    });
    const driver = await idleDriver(11);

    expect(await idle().scan()).toEqual({ asked: 1, expired: 0 });
    expect(await idle().scan(minutesFromNow(3))).toEqual({ asked: 0, expired: 1 });
    expect((await row(driver.id)).workStatus).toBe('UNRESPONSIVE');
  });

  it('driver UNRESPONSIVE tidak muncul sebagai kandidat dispatch', async () => {
    const driver = await idleDriver(130);
    await idle().scan();
    await idle().scan(minutesFromNow(11));

    const ready = await prisma.driver.count({ where: { workStatus: 'READY' } });

    expect(ready).toBe(0);
    expect((await row(driver.id)).workStatus).toBe('UNRESPONSIVE');
  });
});
