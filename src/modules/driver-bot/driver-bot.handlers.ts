import { Injectable } from '@nestjs/common';
import { Context, GrammyError, InlineKeyboard } from 'grammy';
import { blockedMessage, canOperate } from '../drivers/driver-account.rules';
import { DriverActivationService } from '../drivers/driver-activation.service';
import { DriverRow } from '../drivers/driver-mapper';
import { DriverIdleService } from '../drivers/driver-idle.service';
import { serviceClosedRefusal } from '../drivers/driver-jobs.messages';
import { DriverWorkService } from '../drivers/driver-work.service';
import { WorkAction, waitingMinutes } from '../drivers/driver-work.rules';
import {
  MESSAGES,
  Menu,
  NOTICE_BY_ACTION,
  ZoneOption,
  buildMenu,
  linkedMessage,
} from './driver-bot.messages';
import { DispatchCallback, parseDispatchCallback } from '../dispatch/dispatch-callback';
import { DispatchBotHandlers } from './dispatch-bot.handlers';
import { DriverCallback, parseCallback } from './driver-callback';

const NOT_MODIFIED = 'message is not modified';

type Zone = { id: string; code: string; name: string };

function toKeyboard(menu: Menu): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const row of menu.rows) {
    for (const item of row) keyboard.text(item.text, item.callback);
    keyboard.row();
  }
  return keyboard;
}

function toAction(callback: DriverCallback, zone: Zone | null): WorkAction | null {
  switch (callback.type) {
    case 'OFF':
      return { type: 'GO_OFF' };
    case 'BREAK':
      return { type: 'TAKE_BREAK' };
    case 'IDLE_OK':
      return null;
    case 'ON':
      return zone ? { type: 'GO_ON', zoneId: zone.id } : null;
    case 'MOVE':
      return zone ? { type: 'MOVE_ZONE', zoneId: zone.id } : null;
  }
}

/**
 * Isi bot driver (PRD 8.3): penautan akun dan tombol status kerja. Aturan ada di service dan
 * fungsi murni; di sini hanya menerjemahkan pesan Telegram ke pemanggilan itu dan sebaliknya.
 * Isi update (nama, id, teks) sengaja tidak dicatat di log.
 */
@Injectable()
export class DriverBotHandlers {
  constructor(
    private readonly work: DriverWorkService,
    private readonly activation: DriverActivationService,
    private readonly dispatch: DispatchBotHandlers,
    private readonly idle: DriverIdleService,
  ) {}

  async onStart(ctx: Context): Promise<void> {
    if (!ctx.from) return;
    const telegramUserId = BigInt(ctx.from.id);
    const code = typeof ctx.match === 'string' ? ctx.match.trim() : '';
    if (code) return this.link(ctx, code, telegramUserId);

    const driver = await this.work.findByTelegram(telegramUserId);
    if (!driver) {
      await ctx.reply(MESSAGES.welcome);
      return;
    }
    await this.showMenu(ctx, driver);
  }

  async onMenu(ctx: Context): Promise<void> {
    const driver = await this.driverOf(ctx);
    if (!driver) return;
    if (canOperate(driver.accountStatus)) await this.work.touch(driver.id);
    await this.showMenu(ctx, driver);
  }

  async onHelp(ctx: Context): Promise<void> {
    await ctx.reply(MESSAGES.help);
  }

  async onUnknownMessage(ctx: Context): Promise<void> {
    await ctx.reply(MESSAGES.unknownCommand);
  }

  /**
   * Tombol status kerja. Dijawab dulu (batas Telegram, PRD 8.2) baru diproses; hasilnya tampil
   * sebagai menu yang diperbarui, bukan popup, supaya tetap terbaca setelah toast hilang.
   */
  async onCallback(ctx: Context): Promise<void> {
    const data = ctx.callbackQuery?.data ?? '';
    const work = parseCallback(data);
    if (work) return this.runWork(ctx, work);
    const dispatch = parseDispatchCallback(data);
    if (dispatch) return this.routeDispatch(ctx, dispatch);
    await ctx.answerCallbackQuery({ text: MESSAGES.unknownButton, show_alert: true });
  }

  /** `/order`: order berjalan dan ringkasan hari ini. */
  onOrder(ctx: Context): Promise<void> {
    return this.dispatch.onOrder(ctx);
  }

  private routeDispatch(ctx: Context, callback: DispatchCallback): Promise<void> {
    switch (callback.type) {
      case 'TAKE':
        return this.dispatch.onTake(ctx, callback.roundId);
      case 'STATUS':
        return this.dispatch.onStatus(ctx, callback.orderId, callback.step);
      case 'CANCEL':
        return this.dispatch.onCancel(ctx, callback.orderId, callback.reason);
      case 'STAY':
        // "Tetap di zona ini" sama dengan memindahkan ke zona itu: idempoten bila sudah di sana.
        return this.runWork(ctx, { type: 'MOVE', zoneCode: callback.zoneCode });
    }
  }

  private async runWork(ctx: Context, parsed: DriverCallback): Promise<void> {
    await ctx.answerCallbackQuery();

    const driver = await this.driverOf(ctx);
    if (!driver) return;
    const blocked = blockedMessage(driver.accountStatus);
    if (blocked) {
      await ctx.reply(blocked);
      return;
    }
    if (parsed.type === 'IDLE_OK') {
      await this.answerIdle(ctx, driver);
      return;
    }
    await this.perform(ctx, driver, parsed);
  }

  /** Jawaban "Ya, masih standby" (FR-DRV-07): menyegarkan menu dengan keadaan terbaru. */
  private async answerIdle(ctx: Context, driver: DriverRow): Promise<void> {
    const answer = await this.idle.confirm(driver.id);
    const current =
      driver.telegramUserId === null
        ? driver
        : ((await this.work.findByTelegram(driver.telegramUserId)) ?? driver);
    const notice = answer === 'NOTHING' ? MESSAGES.changed : IDLE_NOTICE[answer];
    await this.showMenu(ctx, current, notice, true);
  }

  private async perform(ctx: Context, driver: DriverRow, callback: DriverCallback): Promise<void> {
    const zone =
      callback.type === 'ON' || callback.type === 'MOVE'
        ? ((await this.work.listZones()).find((z) => z.code === callback.zoneCode) ?? null)
        : null;
    const action = toAction(callback, zone);
    if (!action) {
      await this.showMenu(ctx, driver, MESSAGES.zoneMissing, true);
      return;
    }

    const outcome = await this.work.apply(driver, action);
    if (outcome.ok) {
      await this.showMenu(ctx, outcome.driver, NOTICE_BY_ACTION[callback.type], true);
      return;
    }
    const current =
      driver.telegramUserId === null
        ? driver
        : ((await this.work.findByTelegram(driver.telegramUserId)) ?? driver);
    const refusal =
      outcome.reason === 'CLOSED' ? serviceClosedRefusal(outcome.hours) : REFUSALS[outcome.reason];
    await this.showMenu(ctx, current, refusal, true);
  }

  private async link(ctx: Context, code: string, telegramUserId: bigint): Promise<void> {
    const outcome = await this.activation.linkTelegram(code, telegramUserId);
    if (outcome.status === 'LINKED') await ctx.reply(linkedMessage(outcome.driverName));
    else if (outcome.status === 'TELEGRAM_TAKEN') await ctx.reply(MESSAGES.telegramTaken);
    else await ctx.reply(MESSAGES.linkInvalid);
  }

  private async driverOf(ctx: Context): Promise<DriverRow | null> {
    if (!ctx.from) return null;
    const driver = await this.work.findByTelegram(BigInt(ctx.from.id));
    if (!driver) await ctx.reply(MESSAGES.notLinked);
    return driver;
  }

  private async showMenu(
    ctx: Context,
    driver: DriverRow,
    notice?: string,
    edit = false,
  ): Promise<void> {
    const blocked = blockedMessage(driver.accountStatus);
    if (blocked) {
      await ctx.reply(blocked);
      return;
    }
    const zones: ZoneOption[] = await this.work.listZones();
    const menu = buildMenu(
      {
        name: driver.name,
        workStatus: driver.workStatus,
        zone: driver.zone,
        waitingMinutes: waitingMinutes(driver, new Date()),
      },
      zones,
      notice,
    );
    if (!edit) {
      await ctx.reply(menu.text, { reply_markup: toKeyboard(menu) });
      return;
    }
    await this.safeEdit(ctx, menu);
  }

  /** Menekan tombol yang hasilnya sama (idempoten) membuat Telegram menolak edit tanpa perubahan; itu bukan galat. */
  private async safeEdit(ctx: Context, menu: Menu): Promise<void> {
    try {
      await ctx.editMessageText(menu.text, { reply_markup: toKeyboard(menu) });
    } catch (error) {
      if (error instanceof GrammyError && error.description.includes(NOT_MODIFIED)) return;
      throw error;
    }
  }
}

const IDLE_NOTICE = {
  CONFIRMED: NOTICE_BY_ACTION.IDLE_OK,
  RESTORED: 'Anda kembali ON di zona Anda.',
} as const;

const REFUSALS = {
  BUSY: MESSAGES.busy,
  NOT_READY: MESSAGES.notReady,
  CHANGED: MESSAGES.changed,
  NOT_ACTIVE: MESSAGES.changed,
} as const;
