import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DriverRealtimeService } from '../drivers/driver-realtime.service';
import { OrderRealtimeService } from '../orders/order-realtime.service';
import { OrdersService } from '../orders/orders.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { TelegramService } from '../telegram/telegram.service';
import { buildDispatchCallback } from './dispatch-callback';
import {
  groupAssignedMessage,
  groupExpiredMessage,
  groupManualAssignedMessage,
  loserDm,
  reminderDm,
  roundPostMessage,
  winnerDm,
} from './dispatch.messages';
import {
  KeyboardButton,
  MapPoints,
  UrlButton,
  mapButtons,
  orderKeyboard,
} from './dispatch.keyboards';
import { CloseOutcome, OpenedRound } from './dispatch.types';

type Assigned = Extract<CloseOutcome, { type: 'ASSIGNED' }>;

export interface ManualAssigned {
  orderId: string;
  dailyNumber: number;
  driver: { id: string; name: string; plate: string; telegramUserId: bigint | null };
  /** Pesan grup dari ronde otomatis yang diambil alih; `null` bila tidak ada. */
  groupMessageId: number | null;
  /** Status order sebelum aksi (untuk `order.status_changed`). */
  from: Parameters<OrderRealtimeService['updated']>[1]['from'];
  actor: { id: string; name: string };
}
type Expired = Extract<CloseOutcome, { type: 'EXPIRED' }>;

/** Tombol Telegram: callback ke bot, atau tautan (tombol peta). */
export type InlineButton = { text: string; callback_data: string } | { text: string; url: string };

const NO_KEYBOARD = {
  reply_markup: { inline_keyboard: [] as InlineButton[][] },
};

export const toInlineKeyboard = (
  rows: (KeyboardButton | UrlButton)[][],
): { inline_keyboard: InlineButton[][] } => ({
  inline_keyboard: rows.map((row) =>
    row.map((b): InlineButton =>
      'url' in b ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.callback },
    ),
  ),
});

/** Kolom order yang dibutuhkan DM driver (teks, tarif, dan pin peta). */
const DRIVER_ORDER_SELECT = {
  status: true,
  dailyNumber: true,
  service: true,
  pickupText: true,
  dropText: true,
  distanceMeters: true,
  fare: true,
  estPurchase: true,
  note: true,
  scheduledAt: true,
  pickupLat: true,
  pickupLng: true,
  dropLat: true,
  dropLng: true,
  customer: { select: { name: true, phone: true } },
} satisfies Prisma.OrderSelect;

/** Pin hanya bila lat dan lng sama-sama ada (CHECK database menjamin berpasangan). */
const pinOf = (lat: number | null, lng: number | null): MapPoints['pickup'] =>
  lat !== null && lng !== null ? { lat, lng } : null;

const mapPointsOf = (
  order: Prisma.OrderGetPayload<{ select: typeof DRIVER_ORDER_SELECT }>,
): MapPoints => ({
  pickup: pinOf(order.pickupLat, order.pickupLng),
  drop: pinOf(order.dropLat, order.dropLng),
});

/**
 * Semua efek samping dispatch yang terjadi **setelah** transaksi commit: pesan Telegram (grup dan DM)
 * dan event realtime. Kegagalan kirim tidak boleh membatalkan keputusan yang sudah sah; kegagalan
 * dicatat dan dihitung ke kesehatan bot oleh `TelegramService`.
 */
@Injectable()
export class DispatchNotifier {
  private readonly logger = new Logger(DispatchNotifier.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly telegram: TelegramService,
    private readonly realtime: RealtimeService,
    private readonly orders: OrdersService,
    private readonly orderRealtime: OrderRealtimeService,
    private readonly drivers: DriverRealtimeService,
  ) {}

  /** Memposting ronde ke Grup Order; mengembalikan id pesan, atau `null` bila gagal. */
  async postRound(opened: OpenedRound): Promise<number | null> {
    const groupId = this.telegram.orderGroupId;
    if (groupId === null) return null;
    const order = await this.prisma.order.findUniqueOrThrow({
      where: { id: opened.orderId },
      select: {
        dailyNumber: true,
        service: true,
        distanceMeters: true,
        fare: true,
        isOutOfZone: true,
        estPurchase: true,
        pickupZone: { select: { name: true } },
        pickupLandmark: { select: { name: true } },
        dropLandmark: { select: { name: true } },
      },
    });
    const text = roundPostMessage({
      dailyNumber: order.dailyNumber,
      service: order.service,
      pickupZoneName: order.pickupZone.name,
      pickupLandmark: order.pickupLandmark?.name ?? null,
      dropLandmark: order.dropLandmark?.name ?? null,
      distanceMeters: order.distanceMeters,
      fare: order.fare,
      isOutOfZone: order.isOutOfZone,
      estPurchase: order.estPurchase,
      windowSec: opened.windowSec,
      attempt: opened.attempt,
    });
    const take = [
      [
        {
          text: 'AMBIL',
          callback: buildDispatchCallback({ type: 'TAKE', roundId: opened.roundId }),
        },
      ],
    ];
    return this.telegram.sendMessage(groupId, text, { reply_markup: toInlineKeyboard(take) });
  }

  async roundOpened(opened: OpenedRound): Promise<void> {
    this.realtime.emit('dispatch.round_opened', {
      orderId: opened.orderId,
      roundId: opened.roundId,
      closesAt: opened.closesAt.toISOString(),
      attempt: opened.attempt,
    });
    await this.publishOrder(opened.orderId, opened.fromStatus);
  }

  interestAdded(roundId: string, driverId: string, count: number): void {
    this.realtime.emit('dispatch.interest_added', { roundId, driverId, count });
  }

  /** Setelah penetapan: ubah pesan grup, DM detail ke pemenang, DM alasan ke yang kalah, kabari dashboard. */
  async afterAssigned(outcome: Assigned): Promise<void> {
    const groupId = this.telegram.orderGroupId;
    if (groupId !== null && outcome.groupMessageId !== null) {
      await this.telegram.editMessage(
        groupId,
        outcome.groupMessageId,
        groupAssignedMessage(outcome.dailyNumber, outcome.winner.name, outcome.winner.plate),
        NO_KEYBOARD,
      );
    }
    await this.sendWinnerDetail(outcome);
    for (const loser of outcome.losers) {
      await this.telegram.sendMessage(
        loser.telegramUserId,
        loserDm(outcome.dailyNumber, loser.result),
      );
    }
    this.realtime.emit('dispatch.assigned', {
      orderId: outcome.orderId,
      driverId: outcome.winner.id,
      decidedBy: 'BOT',
    });
    await this.publishDriver(outcome.winner.id);
    await this.publishOrder(outcome.orderId, 'WAITING_DRIVER');
  }

  /** Ronde kedaluwarsa tanpa pemenang. `willRetry = false` berarti dispatch menyerah (alert NO_DRIVER). */
  async afterExpired(outcome: Expired, willRetry: boolean): Promise<void> {
    const groupId = this.telegram.orderGroupId;
    if (groupId !== null && outcome.groupMessageId !== null) {
      await this.telegram.editMessage(
        groupId,
        outcome.groupMessageId,
        groupExpiredMessage(outcome.dailyNumber, willRetry),
        NO_KEYBOARD,
      );
    }
    if (willRetry) return;
    this.realtime.emit('dispatch.no_driver', { orderId: outcome.orderId });
    await this.publishOrder(outcome.orderId, 'WAITING_DRIVER');
  }

  /**
   * Setelah penetapan manual (assign/take-over): ubah pesan grup ronde yang diambil alih (bila ada), kirim DM rinci
   * ke driver terpilih, lalu kabari dashboard.
   */
  async afterManualAssigned(input: ManualAssigned): Promise<void> {
    const groupId = this.telegram.orderGroupId;
    if (groupId !== null && input.groupMessageId !== null) {
      await this.telegram.editMessage(
        groupId,
        input.groupMessageId,
        groupManualAssignedMessage(input.dailyNumber, input.driver.name, input.driver.plate),
        NO_KEYBOARD,
      );
    }
    await this.sendDriverView(input.orderId, input.driver.telegramUserId);
    this.realtime.emit('dispatch.assigned', {
      orderId: input.orderId,
      driverId: input.driver.id,
      decidedBy: 'ADMIN',
    });
    await this.publishDriver(input.driver.id);
    await this.publishOrder(input.orderId, input.from, input.actor);
  }

  /** Mengirim tampilan order terkini (teks dan tombol langkah berikutnya) ke DM seorang driver. */
  async sendDriverView(
    orderId: string,
    telegramUserId: bigint | null,
    prefix?: string,
  ): Promise<void> {
    if (telegramUserId === null) return;
    const view = await this.driverOrderView(orderId);
    if (!view) return;
    await this.telegram.sendMessage(
      telegramUserId,
      prefix ? `${prefix}\n\n${view.text}` : view.text,
      {
        reply_markup: view.keyboard,
      },
    );
  }

  /** Ronde ulang: DM ke driver teratas agar tahu ada order yang belum diambil. */
  async remind(dailyNumber: number, telegramUserIds: bigint[]): Promise<void> {
    for (const id of telegramUserIds) await this.telegram.sendMessage(id, reminderDm(dailyNumber));
  }

  /** DM rinci order untuk driver yang memegangnya: teks menurut status order terkini beserta tombol langkah berikutnya. */
  async driverOrderView(
    orderId: string,
  ): Promise<{ text: string; keyboard: ReturnType<typeof toInlineKeyboard> } | null> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: DRIVER_ORDER_SELECT,
    });
    if (!order) return null;
    const timeZone = (await this.settings.getValues())['app.timezone'];
    const text = winnerDm({
      dailyNumber: order.dailyNumber,
      service: order.service,
      customerName: order.customer.name,
      customerPhone: order.customer.phone,
      pickupText: order.pickupText,
      dropText: order.dropText,
      distanceMeters: order.distanceMeters,
      fare: order.fare,
      estPurchase: order.estPurchase,
      note: order.note,
      scheduledAt: order.scheduledAt,
      timeZone,
      status: order.status,
    });
    const rows = [
      ...mapButtons(order.status, mapPointsOf(order)),
      ...orderKeyboard(orderId, order.status),
    ];
    return { text, keyboard: toInlineKeyboard(rows) };
  }

  private async sendWinnerDetail(outcome: Assigned): Promise<void> {
    const view = await this.driverOrderView(outcome.orderId);
    if (!view) return;
    const sent = await this.telegram.sendMessage(outcome.winner.telegramUserId, view.text, {
      reply_markup: view.keyboard,
    });
    if (sent === null) {
      this.logger.warn(
        `DM detail order ${outcome.orderId} ke driver ${outcome.winner.id} gagal terkirim`,
      );
    }
  }

  async publishOrder(
    orderId: string,
    from: Parameters<OrderRealtimeService['updated']>[1]['from'],
    actor: { id: string; name: string } | null = null,
  ): Promise<void> {
    this.orderRealtime.updated(await this.orders.getDetail(orderId), { from, actor });
  }

  async publishDriver(driverId: string): Promise<void> {
    const driver = await this.prisma.driver.findUnique({
      where: { id: driverId },
      select: { id: true, workStatus: true, zoneId: true, readySince: true, lastActivityAt: true },
    });
    if (driver) this.drivers.statusChanged(driver);
  }
}
