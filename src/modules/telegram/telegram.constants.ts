import type { Bot, Transformer } from 'grammy';

/** Hasil `getMe` yang dipakai grammY untuk melewati inisialisasi jaringan. */
export type BotInfo = NonNullable<NonNullable<ConstructorParameters<typeof Bot>[1]>['botInfo']>;

/** Tiga gagal berturut-turut menandai bot bermasalah (PRD 8.1, FR-DSP-09). */
export const FAILURES_BEFORE_UNHEALTHY = 3;

/** Path webhook, tanpa prefix `/api/v1` (sesuai PRD 13); diberi tahu ke Telegram lewat `setWebhook`. */
export const WEBHOOK_ROUTE = 'telegram/webhook/:secret';

export const WEBHOOK_SECRET_HEADER = 'x-telegram-bot-api-secret-token';

/**
 * Titik sambung pengujian: test menyuntikkan `botInfo` (menghindari `getMe` ke jaringan) dan
 * transformer yang menggantikan pemanggilan API Telegram. Di produksi nilainya kosong.
 */
export const TELEGRAM_BOT_OPTIONS = Symbol('TELEGRAM_BOT_OPTIONS');

export interface TelegramBotOptions {
  botInfo?: BotInfo;
  apiTransformer?: Transformer;
}
