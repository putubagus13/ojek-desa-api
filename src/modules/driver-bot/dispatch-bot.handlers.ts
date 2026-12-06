import { Injectable } from '@nestjs/common';
import { Context } from 'grammy';
import { DispatchNotifier, toInlineKeyboard } from '../dispatch/dispatch-notifier.service';
import { DispatchRoundService } from '../dispatch/dispatch-round.service';
import { DriverOrderService, StepOutcome } from '../dispatch/driver-order.service';
import { CancelReason, StatusStep } from '../dispatch/dispatch-callback';
import { InterestOutcome } from '../dispatch/dispatch.types';
import {
  MESSAGES,
  afterDoneMessage,
  driverCancelledDm,
  todaySummary,
} from '../dispatch/dispatch.messages';
import { blockedMessage } from '../drivers/driver-account.rules';
import { DriverRow } from '../drivers/driver-mapper';
import { DriverWorkService } from '../drivers/driver-work.service';
import { buildCallbackKeyboard } from './driver-bot.keyboards';

const TAKE_TEXT: Readonly<Record<InterestOutcome['status'], { text: string; alert: boolean }>> = {
  RECORDED: { text: MESSAGES.recorded, alert: false },
  ALREADY: { text: MESSAGES.alreadyTapped, alert: false },
  ROUND_CLOSED: { text: MESSAGES.roundClosed, alert: true },
  NOT_READY: { text: MESSAGES.notReady, alert: true },
  EXCLUDED: { text: MESSAGES.excluded, alert: true },
};

/**
 * Tombol dan perintah order untuk driver: AMBIL di grup, OTW/JEMPUT/SELESAI dan batal di DM, serta `/order`.
 * Aturannya ada di `DispatchRoundService` dan `DriverOrderService`; di sini hanya menerjemahkan pesan Telegram.
 * Di grup bot hanya menjawab lewat toast (`answerCallbackQuery`): tidak ada balasan yang mengotori grup.
 */
@Injectable()
export class DispatchBotHandlers {
  constructor(
    private readonly work: DriverWorkService,
    private readonly rounds: DispatchRoundService,
    private readonly orders: DriverOrderService,
    private readonly notifier: DispatchNotifier,
  ) {}

  /** AMBIL dari pesan di grup. Dijawab sekali dengan hasilnya; prosesnya hanya beberapa query ringan. */
  async onTake(ctx: Context, roundId: string): Promise<void> {
    const driver = ctx.from ? await this.work.findByTelegram(BigInt(ctx.from.id)) : null;
    if (!driver) return this.toast(ctx, MESSAGES.notLinked, true);
    const blocked = blockedMessage(driver.accountStatus);
    if (blocked) return this.toast(ctx, blocked, true);

    const outcome = await this.rounds.recordInterest(driver.id, roundId);
    const reply = TAKE_TEXT[outcome.status];
    await this.toast(ctx, reply.text, reply.alert);
  }

  async onStatus(ctx: Context, orderId: string, step: StatusStep): Promise<void> {
    await ctx.answerCallbackQuery();
    const driver = await this.activeDriver(ctx);
    if (!driver) return;
    const outcome = await this.orders.advance({ id: driver.id, name: driver.name }, orderId, step);
    await this.afterStep(ctx, outcome);
    if (outcome.ok && outcome.changed && outcome.status === 'COMPLETED')
      await this.offerStay(ctx, driver, outcome.dailyNumber);
  }

  async onCancel(ctx: Context, orderId: string, reason: CancelReason): Promise<void> {
    await ctx.answerCallbackQuery();
    const driver = await this.activeDriver(ctx);
    if (!driver) return;
    const outcome = await this.orders.cancel({ id: driver.id, name: driver.name }, orderId, reason);
    if (!outcome.ok || outcome.status !== 'WAITING_DRIVER') return this.afterStep(ctx, outcome);

    const fresh = await this.work.findByTelegram(BigInt(ctx.from?.id ?? 0));
    await this.edit(ctx, driverCancelledDm(outcome.dailyNumber, fresh?.zone?.name ?? null), []);
  }

  /** `/order`: order yang sedang berjalan (dengan tombolnya) dan ringkasan hari ini. */
  async onOrder(ctx: Context): Promise<void> {
    const driver = ctx.from ? await this.work.findByTelegram(BigInt(ctx.from.id)) : null;
    if (!driver) return void (await ctx.reply(MESSAGES.notLinked));
    const blocked = blockedMessage(driver.accountStatus);
    if (blocked) return void (await ctx.reply(blocked));

    const completed = todaySummary(await this.orders.completedToday(driver.id));
    const active = await this.orders.activeOrder(driver.id);
    const view = active ? await this.notifier.driverOrderView(active.id) : null;
    if (!view) return void (await ctx.reply(`${MESSAGES.noActiveOrder}\n${completed}`));
    await ctx.reply(`${view.text}\n\n${completed}`, { reply_markup: view.keyboard });
  }

  private async afterStep(ctx: Context, outcome: StepOutcome): Promise<void> {
    if (!outcome.ok && outcome.reason === 'NOT_YOURS')
      return this.edit(ctx, MESSAGES.notYourOrder, []);
    const orderId = outcome.ok ? outcome.orderId : this.orderIdOf(ctx);
    const view = orderId ? await this.notifier.driverOrderView(orderId) : null;
    if (!view) return this.edit(ctx, MESSAGES.noActiveOrder, []);
    const note = outcome.ok ? '' : `${MESSAGES.staleStep}\n\n`;
    await this.edit(ctx, `${note}${view.text}`, view.keyboard.inline_keyboard);
  }

  /** Setelah SELESAI: tanyakan zona standby berikutnya lewat tombol `stay:` / pindah zona / OFF. */
  private async offerStay(ctx: Context, driver: DriverRow, dailyNumber: number): Promise<void> {
    const fresh = await this.work.findByTelegram(driver.telegramUserId ?? BigInt(0));
    const zones = await this.work.listZones();
    const keyboard = buildCallbackKeyboard(fresh?.zone ?? null, zones);
    await ctx.reply(afterDoneMessage(dailyNumber, fresh?.zone?.name ?? null), {
      reply_markup: toInlineKeyboard(keyboard),
    });
  }

  private async activeDriver(ctx: Context): Promise<DriverRow | null> {
    const driver = ctx.from ? await this.work.findByTelegram(BigInt(ctx.from.id)) : null;
    if (!driver) {
      await ctx.reply(MESSAGES.notLinked);
      return null;
    }
    const blocked = blockedMessage(driver.accountStatus);
    if (blocked) {
      await ctx.reply(blocked);
      return null;
    }
    return driver;
  }

  private async toast(ctx: Context, text: string, alert: boolean): Promise<void> {
    await ctx.answerCallbackQuery({ text, show_alert: alert });
  }

  /** Mengubah pesan tombol; teks yang sama (tekan ganda) bukan galat. */
  private async edit(
    ctx: Context,
    text: string,
    rows: { text: string; callback_data: string }[][],
  ): Promise<void> {
    try {
      await ctx.editMessageText(text, { reply_markup: { inline_keyboard: rows } });
    } catch (error) {
      if (error instanceof Error && error.message.includes('message is not modified')) return;
      throw error;
    }
  }

  /** Id order dari data tombol yang ditekan (`st:<id>:…` / `cxl:<id>:…`), untuk menyegarkan pesan yang basi. */
  private orderIdOf(ctx: Context): string | null {
    const match = /^(?:st|cxl):([a-z0-9]+):/.exec(ctx.callbackQuery?.data ?? '');
    return match?.[1] ?? null;
  }
}
