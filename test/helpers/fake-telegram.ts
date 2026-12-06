import { INestApplication } from '@nestjs/common';
import type { Transformer } from 'grammy';
import { BotInfo, TelegramBotOptions } from '../../src/modules/telegram/telegram.constants';

export interface RecordedCall {
  method: string;
  payload: Record<string, unknown>;
}

/** Bot info palsu agar grammY tidak memanggil `getMe` ke jaringan. */
export const FAKE_BOT_INFO: BotInfo = {
  id: 999_000_111,
  is_bot: true,
  first_name: 'Ojek Desa Uji',
  username: 'ojek_desa_uji_bot',
  can_join_groups: true,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
  can_connect_to_business: false,
  has_main_web_app: false,
  has_topics_enabled: false,
  allows_users_to_create_topics: false,
  supports_guest_queries: false,
  needs_inline_query_location: false,
  has_topic_sidebar: false,
  can_manage_bots: false,
  supports_join_request_queries: false,
};

/**
 * Pengganti server Telegram untuk test: mencatat semua panggilan API, menjawab sukses, dan bisa
 * disuruh gagal. Tidak ada permintaan jaringan yang pernah keluar dari test.
 */
export class FakeTelegram {
  readonly calls: RecordedCall[] = [];
  private failures: {
    method: string | null;
    remaining: number;
    errorCode: number;
    description: string;
  }[] = [];

  readonly options: TelegramBotOptions = {
    botInfo: FAKE_BOT_INFO,
    apiTransformer: ((_prev, method, payload) => {
      this.calls.push({ method, payload });
      const failure = this.failures.find(
        (f) => f.remaining > 0 && (f.method === null || f.method === method),
      );
      if (failure) {
        failure.remaining -= 1;
        return Promise.resolve({
          ok: false,
          error_code: failure.errorCode,
          description: failure.description,
        });
      }
      return Promise.resolve({ ok: true, result: resultOf(method) });
    }) as Transformer,
  };

  /** Membuat `count` panggilan berikutnya (semua method, atau hanya `method`) gagal dengan `errorCode`. */
  failNext(
    count: number,
    errorCode = 500,
    method: string | null = null,
    description = 'fake failure',
  ): void {
    this.failures.push({ method, remaining: count, errorCode, description });
  }

  reset(): void {
    this.calls.length = 0;
    this.failures = [];
  }

  callsTo(method: string): RecordedCall[] {
    return this.calls.filter((call) => call.method === method);
  }

  /** Teks semua pesan yang dikirim/diubah sampai sekarang. */
  texts(): string[] {
    return this.calls
      .filter((call) => call.method === 'sendMessage' || call.method === 'editMessageText')
      .map((call) => String(call.payload.text));
  }
}

function resultOf(method: string): unknown {
  if (method === 'sendMessage') {
    return { message_id: 1, date: 0, chat: { id: 1, type: 'private', first_name: 'x' } };
  }
  if (method === 'getMe') return FAKE_BOT_INFO;
  return true;
}

const registry = new WeakMap<INestApplication, FakeTelegram>();

export const registerFakeTelegram = (app: INestApplication, fake: FakeTelegram): void => {
  registry.set(app, fake);
};

export function fakeTelegramOf(app: INestApplication): FakeTelegram {
  const fake = registry.get(app);
  if (!fake) throw new Error('Aplikasi test tidak dibuat dengan createTestApp');
  return fake;
}
