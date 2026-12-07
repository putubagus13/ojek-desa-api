import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'node:crypto';
import { Bot, GrammyError, HttpError, type Api, type Transformer } from 'grammy';
import type { Update } from 'grammy/types';
import { Env } from '../../config/env.schema';
import { RealtimeService } from '../realtime/realtime.service';
import {
  FAILURES_BEFORE_UNHEALTHY,
  TELEGRAM_BOT_OPTIONS,
  TelegramBotOptions,
} from './telegram.constants';
import { FailureCounter, HealthChange, isBotFailure } from './telegram-health';

export type BotHealth = 'disabled' | 'healthy' | 'degraded';

export type SendOptions = Parameters<Api['sendMessage']>[2];
export type EditOptions = Parameters<Api['editMessageText']>[3];

const NOT_MODIFIED = 'message is not modified';

const unavailable = (code: string, message: string): ServiceUnavailableException =>
  new ServiceUnavailableException({ code, message });

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/**
 * Satu-satunya pemilik instance bot grammY (PRD 8.1). Semua panggilan keluar ke Telegram melewati
 * satu transformer yang menghitung kegagalan beruntun; ketiga kegagalan berturut-turut mengirim
 * `bot.health` ke dashboard. Tanpa `TELEGRAM_BOT_TOKEN`, bot nonaktif dan API tetap berjalan.
 */
@Injectable()
export class TelegramService implements OnModuleDestroy {
  private readonly logger = new Logger(TelegramService.name);
  private readonly counter = new FailureCounter(FAILURES_BEFORE_UNHEALTHY);
  private readonly token: string | undefined;
  private readonly mode: Env['TELEGRAM_MODE'];
  private readonly webhookSecret: string | undefined;
  readonly orderGroupId: number | null;
  private initPromise: Promise<void> | null = null;
  private failureReason: string | null = null;
  readonly bot: Bot | null;

  constructor(
    config: ConfigService<Env, true>,
    private readonly realtime: RealtimeService,
    @Optional() @Inject(TELEGRAM_BOT_OPTIONS) options?: TelegramBotOptions,
  ) {
    this.token = config.get('TELEGRAM_BOT_TOKEN', { infer: true });
    this.mode = config.get('TELEGRAM_MODE', { infer: true });
    this.webhookSecret = config.get('TELEGRAM_WEBHOOK_SECRET', { infer: true });
    this.orderGroupId = config.get('TELEGRAM_ORDER_GROUP_ID', { infer: true }) ?? null;
    this.bot = this.token ? new Bot(this.token, { botInfo: options?.botInfo }) : null;
    this.bot?.catch((error) =>
      this.logger.error(`Handler bot gagal: ${this.describe(error.error)}`),
    );
    if (this.bot) this.installTransformers(this.bot, options?.apiTransformer);
  }

  get enabled(): boolean {
    return this.bot !== null;
  }

  get webhookMode(): boolean {
    return this.enabled && this.mode === 'webhook';
  }

  /** Alasan kegagalan terakhir yang membuat bot dianggap bermasalah; `null` saat sehat atau nonaktif. */
  get lastError(): string | null {
    return this.counter.healthy ? null : this.failureReason;
  }

  health(): BotHealth {
    if (!this.bot) return 'disabled';
    return this.counter.healthy ? 'healthy' : 'degraded';
  }

  /**
   * Mengirim pesan ke chat pribadi atau grup; mengembalikan id pesan, atau `null` bila gagal. Kegagalan
   * sudah dihitung penghitung kesehatan; di sini hanya dicatat, tanpa isi pesan (memuat data customer).
   */
  async sendMessage(
    chatId: number | bigint,
    text: string,
    options?: SendOptions,
  ): Promise<number | null> {
    if (!this.bot) return null;
    try {
      return (await this.bot.api.sendMessage(Number(chatId), text, options)).message_id;
    } catch (error) {
      this.logger.warn(`Gagal mengirim pesan Telegram: ${this.describe(error)}`);
      return null;
    }
  }

  /** Mengubah pesan yang sudah terkirim. "Tidak ada perubahan" dianggap berhasil (idempoten). */
  async editMessage(
    chatId: number | bigint,
    messageId: number,
    text: string,
    options?: EditOptions,
  ): Promise<boolean> {
    if (!this.bot) return false;
    try {
      await this.bot.api.editMessageText(Number(chatId), messageId, text, options);
      return true;
    } catch (error) {
      if (error instanceof GrammyError && error.description.includes(NOT_MODIFIED)) return true;
      this.logger.warn(`Gagal mengubah pesan Telegram: ${this.describe(error)}`);
      return false;
    }
  }

  /** Username bot untuk membentuk `t.me/<username>?start=<kode>`. */
  async botUsername(): Promise<string> {
    const bot = this.requireBot();
    try {
      await this.ensureInit(bot);
    } catch (error) {
      this.logger.error(`Gagal menghubungi Telegram: ${this.describe(error)}`);
      throw unavailable(
        'BOT_UNAVAILABLE',
        'Bot Telegram tidak terjangkau saat ini. Coba lagi sebentar.',
      );
    }
    const username = bot.botInfo.username;
    if (!username) {
      throw unavailable(
        'BOT_UNAVAILABLE',
        'Bot Telegram belum punya username, tautan aktivasi tidak bisa dibuat.',
      );
    }
    return username;
  }

  /** Memproses satu update dari webhook. Galat handler dicatat, tidak dilempar ke Telegram. */
  async handleUpdate(update: Update): Promise<void> {
    const bot = this.requireBot();
    await this.ensureInit(bot);
    try {
      await bot.handleUpdate(update);
    } catch (error) {
      // Dijawab 200 walau handler gagal: Telegram mengirim ulang update yang tidak dijawab 200, sehingga
      // satu update bermasalah akan terus berulang dan menahan antrean. Driver cukup menekan tombol lagi.
      this.logger.error(`Handler bot gagal: ${this.describe(error)}`);
    }
  }

  /** Perbandingan waktu-konstan; path dan header harus sama-sama cocok dengan `TELEGRAM_WEBHOOK_SECRET`. */
  isValidWebhookSecret(pathSecret: string, headerSecret: string | undefined): boolean {
    if (!this.webhookSecret || headerSecret === undefined) return false;
    const expected = digest(this.webhookSecret);
    return (
      timingSafeEqual(expected, digest(pathSecret)) &&
      timingSafeEqual(expected, digest(headerSecret))
    );
  }

  /** Menjalankan long polling (mode lokal). Di mode webhook tidak melakukan apa pun. */
  start(): void {
    if (!this.bot || this.mode !== 'polling') return;
    const bot = this.bot;
    void bot
      .start({ onStart: (info) => this.logger.log(`Bot @${info.username} polling`) })
      .catch((error: unknown) => this.logger.error(`Polling berhenti: ${this.describe(error)}`));
  }

  async onModuleDestroy(): Promise<void> {
    if (this.bot?.isRunning()) await this.bot.stop();
  }

  private requireBot(): Bot {
    if (this.bot) return this.bot;
    throw unavailable(
      'BOT_NOT_CONFIGURED',
      'Bot Telegram belum dikonfigurasi (TELEGRAM_BOT_TOKEN kosong).',
    );
  }

  private ensureInit(bot: Bot): Promise<void> {
    this.initPromise ??= bot.init().catch((error: unknown) => {
      this.initPromise = null;
      throw error;
    });
    return this.initPromise;
  }

  /** Transformer terpasang belakangan = paling luar, sehingga penghitung melihat hasil akhir semuanya. */
  private installTransformers(bot: Bot, injected: Transformer | undefined): void {
    if (injected) bot.api.config.use(injected);
    bot.api.config.use(async (prev, method, payload, signal) => {
      try {
        const result = await prev(method, payload, signal);
        this.record(
          { ok: result.ok, errorCode: result.ok ? undefined : result.error_code },
          result.ok ? '' : result.description,
        );
        return result;
      } catch (error) {
        this.record({ ok: false, network: error instanceof HttpError }, this.describe(error));
        throw error;
      }
    });
  }

  private record(outcome: Parameters<typeof isBotFailure>[0], reason: string): void {
    const change = isBotFailure(outcome) ? this.counter.failure(reason) : this.counter.success();
    if (change) this.announce(change);
  }

  private announce(change: HealthChange): void {
    this.failureReason = change.healthy ? null : (change.lastError ?? null);
    this.logger.warn(
      change.healthy ? 'Bot Telegram pulih' : `Bot Telegram bermasalah: ${change.lastError}`,
    );
    this.realtime.emit('bot.health', change);
  }

  /** Teks galat tanpa token (URL galat jaringan bisa memuatnya). */
  private describe(error: unknown): string {
    const text =
      error instanceof GrammyError || error instanceof HttpError || error instanceof Error
        ? error.message
        : String(error);
    return this.token ? text.split(this.token).join('***') : text;
  }
}
