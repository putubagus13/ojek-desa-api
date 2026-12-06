import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TelegramService } from '../src/modules/telegram/telegram.service';
import { httpServer } from './helpers/create-test-app';
import { useE2eApp } from './helpers/e2e-app';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';

describe('Pintu kirim pesan Telegram dan Redis di /health (e2e)', () => {
  let app: INestApplication;
  let fake: FakeTelegram;
  useE2eApp((context) => {
    app = context.app;
    fake = fakeTelegramOf(context.app);
  });
  beforeEach(() => fake.reset());

  const telegram = (): TelegramService => app.get(TelegramService);

  it('sendMessage mengembalikan id pesan dan mengirim id chat sebagai angka (termasuk bigint)', async () => {
    const id = await telegram().sendMessage(5001n, 'halo', {
      reply_markup: { inline_keyboard: [] },
    });

    expect(id).toBe(1);
    expect(fake.callsTo('sendMessage')[0]?.payload).toMatchObject({ chat_id: 5001, text: 'halo' });
  });

  it('sendMessage yang gagal mengembalikan null tanpa melempar galat', async () => {
    fake.failNext(1, 500, 'sendMessage');

    await expect(telegram().sendMessage(5001, 'halo')).resolves.toBeNull();
  });

  it('editMessage: berhasil → true; "message is not modified" → true; galat lain → false', async () => {
    expect(await telegram().editMessage(-100123456, 9, 'baru')).toBe(true);

    fake.failNext(1, 400, 'editMessageText', 'Bad Request: message is not modified');
    expect(await telegram().editMessage(-100123456, 9, 'baru')).toBe(true);

    fake.failNext(1, 400, 'editMessageText', 'Bad Request: message to edit not found');
    expect(await telegram().editMessage(-100123456, 9, 'baru')).toBe(false);
  });

  it('id grup order dibaca dari env', () => {
    expect(telegram().orderGroupId).toBe(-1009999999999);
  });

  it('/health memuat status database dan Redis', async () => {
    const res = await request(httpServer(app)).get('/health').expect(200);

    expect((res.body as { info: Record<string, { status: string }> }).info).toMatchObject({
      database: { status: 'up' },
      redis: { status: 'up' },
      telegram: { status: 'up' },
    });
  });
});
