import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { httpServer } from './create-test-app';

const SECRET = 'rahasia-webhook-uji-0123456789';

let updateId = 1000;
const nextId = (): number => (updateId += 1);

type ChatType = 'private' | 'group';

/** Update `/perintah [argumen]` dari pengguna Telegram `fromId`. */
export function commandUpdate(
  text: string,
  fromId: number,
  chatType: ChatType = 'private',
): object {
  const commandLength = text.split(' ')[0]?.length ?? 0;
  return {
    update_id: nextId(),
    message: {
      message_id: nextId(),
      date: 0,
      chat: { id: fromId, type: chatType, first_name: 'Driver' },
      from: { id: fromId, is_bot: false, first_name: 'Driver' },
      text,
      entities: text.startsWith('/')
        ? [{ type: 'bot_command', offset: 0, length: commandLength }]
        : undefined,
    },
  };
}

/** Update penekanan tombol inline dengan `data` tertentu; `chatId` berbeda dari `fromId` berarti tombol di grup. */
export function callbackUpdate(
  data: string,
  fromId: number,
  options: { chatId?: number; chatType?: 'private' | 'supergroup' } = {},
): object {
  const chatId = options.chatId ?? fromId;
  return {
    update_id: nextId(),
    callback_query: {
      id: `cb-${nextId()}`,
      from: { id: fromId, is_bot: false, first_name: 'Driver' },
      chat_instance: 'uji',
      data,
      message: {
        message_id: 7,
        date: 0,
        chat: { id: chatId, type: options.chatType ?? 'private', first_name: 'Driver' },
        text: 'menu',
      },
    },
  };
}

/** Mengirim update ke webhook seperti Telegram, dengan secret path dan header yang benar. */
export async function sendUpdate(app: INestApplication, update: object): Promise<void> {
  await request(httpServer(app))
    .post(`/telegram/webhook/${SECRET}`)
    .set('X-Telegram-Bot-Api-Secret-Token', SECRET)
    .send(update)
    .expect(200);
}
