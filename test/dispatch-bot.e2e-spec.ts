import { INestApplication } from '@nestjs/common';
import { Driver } from '@prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import { DispatchFixture, openRoundFor, readyDriver } from './helpers/dispatch-fixtures';
import { useE2eApp } from './helpers/e2e-app';
import { createDriver } from './helpers/factories';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';
import { callbackUpdate, commandUpdate, sendUpdate } from './helpers/telegram-updates';

const GROUP_ID = -1009999999999;

describe('Bot: tombol AMBIL di grup (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let fake: FakeTelegram;
  useE2eApp((context) => {
    app = context.app;
    prisma = context.prisma;
    fake = fakeTelegramOf(context.app);
  });
  beforeEach(() => fake.reset());

  const take = (roundId: string, driver: Driver): Promise<void> =>
    sendUpdate(
      app,
      callbackUpdate(`amb:${roundId}`, Number(driver.telegramUserId), {
        chatId: GROUP_ID,
        chatType: 'supergroup',
      }),
    );
  const lastToast = (): { text?: string; show_alert?: boolean } =>
    fake.callsTo('answerCallbackQuery').at(-1)?.payload ?? {};
  const open = (): Promise<{ fix: DispatchFixture; roundId: string }> => openRoundFor(app, prisma);

  it('driver READY: minat tercatat, dijawab toast tanpa mengotori grup dengan balasan', async () => {
    const { fix, roundId } = await open();
    const driver = await readyDriver(prisma, fix.zones.A);
    fake.reset();

    await take(roundId, driver);

    expect(await prisma.dispatchInterest.findMany()).toMatchObject([
      { roundId, driverId: driver.id },
    ]);
    expect(lastToast()).toMatchObject({
      text: expect.stringContaining('Minat tercatat') as string,
      show_alert: false,
    });
    expect(fake.callsTo('sendMessage')).toHaveLength(0);
    expect(fake.callsTo('editMessageText')).toHaveLength(0);
  });

  it('menekan dua kali: tidak menggandakan minat, dijawab "sudah menekan"', async () => {
    const { fix, roundId } = await open();
    const driver = await readyDriver(prisma, fix.zones.A);

    await take(roundId, driver);
    await take(roundId, driver);

    expect(await prisma.dispatchInterest.count()).toBe(1);
    expect(lastToast().text).toContain('sudah menekan AMBIL');
  });

  it.each([
    ['driver OFF', { workStatus: 'OFF' as const }, 'berstatus ON'],
    ['driver istirahat', { workStatus: 'BREAK' as const }, 'berstatus ON'],
  ])('%s: ditolak dengan peringatan', async (_label, over, expected) => {
    const { fix, roundId } = await open();
    const driver = await createDriver(prisma, {
      accountStatus: 'ACTIVE',
      telegramUserId: 6100n,
      zoneId: fix.zones.A,
      ...over,
    });

    await take(roundId, driver);

    expect(await prisma.dispatchInterest.count()).toBe(0);
    expect(lastToast()).toMatchObject({
      text: expect.stringContaining(expected) as string,
      show_alert: true,
    });
  });

  it('akun Telegram tidak dikenal dan driver yang ditangguhkan ditolak', async () => {
    const { roundId } = await open();
    const suspended = await createDriver(prisma, {
      accountStatus: 'SUSPENDED',
      telegramUserId: 6101n,
    });

    await sendUpdate(
      app,
      callbackUpdate(`amb:${roundId}`, 6999, { chatId: GROUP_ID, chatType: 'supergroup' }),
    );
    expect(lastToast().text).toContain('belum tertaut');
    await take(roundId, suspended);
    expect(lastToast().text).toContain('ditangguhkan');
    expect(await prisma.dispatchInterest.count()).toBe(0);
  });

  it('ronde yang sudah ditutup atau data tombol aneh: dijawab peringatan, tidak ada perubahan', async () => {
    const { fix, roundId } = await open();
    const driver = await readyDriver(prisma, fix.zones.A);
    await prisma.dispatchRound.update({ where: { id: roundId }, data: { status: 'CLOSED' } });

    await take(roundId, driver);
    expect(lastToast()).toMatchObject({
      text: expect.stringContaining('tidak menerima pengambilan') as string,
      show_alert: true,
    });

    await sendUpdate(
      app,
      callbackUpdate('amb:xyz', Number(driver.telegramUserId), {
        chatId: GROUP_ID,
        chatType: 'supergroup',
      }),
    );
    expect(lastToast().show_alert).toBe(true);
    expect(await prisma.dispatchInterest.count()).toBe(0);
  });

  it('driver yang sudah mundur dari order ini tidak bisa mengambilnya lagi', async () => {
    const { fix, roundId } = await open();
    const driver = await readyDriver(prisma, fix.zones.A);
    await prisma.dispatchRound.create({
      data: { orderId: fix.orderId, mode: 'AUTO', status: 'CLOSED', winnerDriverId: driver.id },
    });

    await take(roundId, driver);

    expect(lastToast().text).toContain('tidak bisa mengambil order ini lagi');
  });

  it('perintah /order dari akun yang tidak dikenal atau di grup tidak berbuat apa-apa selain petunjuk', async () => {
    await sendUpdate(app, commandUpdate('/order', 6998));
    expect(fake.texts().at(-1)).toContain('belum tertaut');

    fake.reset();
    await sendUpdate(app, commandUpdate('/order', 6998, 'group'));
    expect(fake.calls).toHaveLength(0);
  });
});
