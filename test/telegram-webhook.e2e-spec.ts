import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TelegramService } from '../src/modules/telegram/telegram.service';
import { httpServer } from './helpers/create-test-app';
import { useE2eApp } from './helpers/e2e-app';
import { FakeTelegram, fakeTelegramOf } from './helpers/fake-telegram';

const SECRET = 'rahasia-webhook-uji-0123456789';
const HEADER = 'X-Telegram-Bot-Api-Secret-Token';

describe('Webhook dan kesehatan bot Telegram (e2e)', () => {
  let app: INestApplication;
  let fake: FakeTelegram;
  useE2eApp((context) => {
    app = context.app;
    fake = fakeTelegramOf(context.app);
  });
  beforeEach(() => fake.reset());

  const hook = (
    path = SECRET,
    header: string | null = SECRET,
    body: object = { update_id: 1 },
  ): request.Test => {
    const call = request(httpServer(app)).post(`/telegram/webhook/${path}`);
    if (header !== null) call.set(HEADER, header);
    return call.send(body);
  };
  const messageUpdate = (text: string): object => ({
    update_id: 10,
    message: {
      message_id: 5,
      date: 0,
      chat: { id: 42, type: 'private', first_name: 'Made' },
      from: { id: 42, is_bot: false, first_name: 'Made' },
      text,
      entities: text.startsWith('/')
        ? [{ type: 'bot_command', offset: 0, length: text.split(' ')[0]?.length ?? 0 }]
        : undefined,
    },
  });

  describe('keamanan webhook', () => {
    it('secret path dan header benar → 200 tanpa envelope', async () => {
      const res = await hook().expect(200);

      expect(res.body).toEqual({});
    });

    it.each([
      ['secret path salah', 'salah-salah-salah-salah', SECRET],
      ['header salah', SECRET, 'salah-salah-salah-salah'],
      ['header tidak ada', SECRET, null],
    ])('%s → 404 dan update tidak diproses', async (_label, path, header) => {
      await hook(path, header, messageUpdate('/start')).expect(404);

      expect(fake.calls).toHaveLength(0);
    });

    it('badan bukan update Telegram → 400', async () => {
      await hook(SECRET, SECRET, { halo: 'dunia' }).expect(400);
    });

    it('rute tidak memakai prefix /api/v1', async () => {
      await request(httpServer(app))
        .post(`/api/v1/telegram/webhook/${SECRET}`)
        .set(HEADER, SECRET)
        .send({ update_id: 1 })
        .expect(404);
    });

    it('galat di handler (mis. Telegram menolak balasan) tetap dijawab 200 agar update tidak dikirim ulang terus', async () => {
      fake.failNext(1, 500, 'sendMessage');

      await hook(SECRET, SECRET, messageUpdate('/bantuan')).expect(200);

      expect(fake.callsTo('sendMessage')).toHaveLength(1);
    });

    it('update dari pengguna tak dikenal tetap dijawab 200 (agar Telegram tidak mengulang)', async () => {
      await hook(SECRET, SECRET, messageUpdate('halo')).expect(200);
    });
  });

  describe('kesehatan bot (FR-DSP-09)', () => {
    const health = async (): Promise<string> =>
      (
        (await request(httpServer(app)).get('/health').expect(200)).body as {
          info: { telegram: { bot: string } };
        }
      ).info.telegram.bot;
    const username = (): Promise<string> => app.get(TelegramService).botUsername();

    it('sehat saat awal dan /health menyebut statusnya tanpa menggagalkan pemeriksaan', async () => {
      expect(await health()).toBe('healthy');
      expect(await username()).toBe('ojek_desa_uji_bot');
    });

    it('tiga gagal berturut-turut (5xx) → degraded; pulih setelah satu sukses; /health tetap 200', async () => {
      fake.failNext(3, 500, 'sendMessage');
      const send = (): Promise<unknown> =>
        app
          .get(TelegramService)
          .bot?.api.sendMessage(1, 'x')
          .catch(() => undefined) ?? Promise.resolve();

      await send();
      await send();
      expect(await health()).toBe('healthy');
      await send();
      expect(await health()).toBe('degraded');

      await send();
      expect(await health()).toBe('healthy');
    });

    it('galat khusus satu chat (403 diblokir, 400) tidak dihitung sebagai bot bermasalah', async () => {
      fake.failNext(5, 403, 'sendMessage');
      const send = (): Promise<unknown> =>
        app
          .get(TelegramService)
          .bot?.api.sendMessage(1, 'x')
          .catch(() => undefined) ?? Promise.resolve();

      for (let i = 0; i < 5; i += 1) await send();

      expect(await health()).toBe('healthy');
    });
  });
});
