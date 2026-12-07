import { Injectable } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DriverRealtimeService } from '../drivers/driver-realtime.service';
import { canTransition } from '../orders/order-status.rules';
import { localDateKey } from '../orders/order-code';
import { recordOrderEvent } from '../orders/order-events';
import { OrderRealtimeService } from '../orders/order-realtime.service';
import { OrdersService } from '../orders/orders.service';
import { SettingsService } from '../settings/settings.service';
import { ServiceHoursService } from '../service-hours/service-hours.service';
import { releaseDriver } from './dispatch-assignment';
import { ACTIVE_ORDER_STATUSES } from './dispatch-candidates.service';
import { CancelReason, STEP_TARGET, StatusStep } from './dispatch-callback';
import { DispatchRoundService } from './dispatch-round.service';
import { cancelReasonText } from './dispatch.messages';

export type DriverActor = { id: string; name: string };

export type StepOutcome =
  | { ok: true; orderId: string; status: OrderStatus; dailyNumber: number; changed: boolean }
  | { ok: false; reason: 'NOT_FOUND' | 'NOT_YOURS' | 'STALE' };

const CANCELLABLE: readonly OrderStatus[] = ['ASSIGNED', 'HEADING_PICKUP'];

/**
 * Langkah order oleh driver lewat tombol bot: OTW → JEMPUT → SELESAI dan batal (FR-ORD-03, FR-ORD-06).
 * Setiap langkah adalah UPDATE bersyarat (status dan driver harus masih sama) dengan riwayat di transaksi
 * yang sama, sehingga tombol basi atau tekan ganda tidak merusak order.
 */
@Injectable()
export class DriverOrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly orders: OrdersService,
    private readonly orderRealtime: OrderRealtimeService,
    private readonly drivers: DriverRealtimeService,
    private readonly rounds: DispatchRoundService,
    private readonly hours: ServiceHoursService,
  ) {}

  /** Menjalankan satu langkah status. Menekan tombol yang hasilnya sudah tercapai berhasil tanpa mengubah apa pun. */
  async advance(driver: DriverActor, orderId: string, step: StatusStep): Promise<StepOutcome> {
    const order = await this.ownedOrder(driver.id, orderId);
    if ('reason' in order) return order;
    return this.moveStep({
      orderId,
      order,
      driverId: driver.id,
      target: STEP_TARGET[step],
      actor: { type: 'DRIVER', id: driver.id, name: driver.name },
      note: STEP_NOTE[step],
    });
  }

  /**
   * Admin menjalankan langkah atas nama driver (FR-DSP-07, mis. HP driver mati). Aturan dan hasilnya sama dengan
   * tombol driver; yang berbeda hanya pelaku di riwayat dan alasan yang wajib dicatat.
   */
  async advanceByAdmin(
    admin: DriverActor,
    orderId: string,
    step: StatusStep,
    reason: string,
  ): Promise<StepOutcome & { driverId?: string }> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { status: true, dailyNumber: true, driverId: true },
    });
    if (!order) return { ok: false, reason: 'NOT_FOUND' };
    if (!order.driverId) return { ok: false, reason: 'STALE' };
    const outcome = await this.moveStep({
      orderId,
      order,
      driverId: order.driverId,
      target: STEP_TARGET[step],
      actor: { type: 'ADMIN', id: admin.id, name: admin.name },
      note: `${STEP_NOTE[step]} (atas nama driver oleh admin: ${reason})`,
    });
    return { ...outcome, driverId: order.driverId };
  }

  /** Driver membatalkan sebelum ON_TRIP: order kembali mencari driver dengan ronde baru, driver ini dikecualikan. */
  async cancel(driver: DriverActor, orderId: string, reason: CancelReason): Promise<StepOutcome> {
    const order = await this.ownedOrder(driver.id, orderId);
    if ('reason' in order) return order;
    if (!CANCELLABLE.includes(order.status)) return { ok: false, reason: 'STALE' };

    const serviceOpen = await this.hours.isOpen();
    const moved = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.order.updateMany({
        where: { id: orderId, driverId: driver.id, status: order.status },
        data: { status: 'WAITING_DRIVER', driverId: null, statusChangedAt: new Date() },
      });
      if (count === 0) return false;
      await recordOrderEvent(tx, {
        orderId,
        fromStatus: order.status,
        toStatus: 'WAITING_DRIVER',
        actorType: 'DRIVER',
        actorId: driver.id,
        note: `Dibatalkan driver (${cancelReasonText(reason)})`,
      });
      await releaseDriver(tx, driver.id, new Date(), serviceOpen);
      return true;
    });
    if (!moved) return { ok: false, reason: 'STALE' };
    await this.publish(orderId, order.status, driver, true);
    await this.reopen(orderId);
    return {
      ok: true,
      orderId,
      status: 'WAITING_DRIVER',
      dailyNumber: order.dailyNumber,
      changed: true,
    };
  }

  /** Order yang sedang dipegang driver (satu saja, dijaga indeks unik), atau `null`. */
  activeOrder(driverId: string): Promise<{ id: string; status: OrderStatus } | null> {
    return this.prisma.order.findFirst({
      where: { driverId, status: { in: [...ACTIVE_ORDER_STATUSES] } },
      select: { id: true, status: true },
    });
  }

  /** Jumlah order selesai hari ini (menurut app.timezone) untuk ringkasan `/order`. */
  async completedToday(driverId: string, now = new Date()): Promise<number> {
    const timezone = (await this.settings.getValues())['app.timezone'];
    return this.prisma.order.count({
      where: { driverId, status: 'COMPLETED', dateKey: localDateKey(now, timezone) },
    });
  }

  private async moveStep(input: {
    orderId: string;
    order: { status: OrderStatus; dailyNumber: number };
    driverId: string;
    target: OrderStatus;
    actor: { type: 'DRIVER' | 'ADMIN'; id: string; name: string };
    note: string;
  }): Promise<StepOutcome> {
    const { orderId, order, driverId, target, actor } = input;
    const base = { ok: true as const, orderId, dailyNumber: order.dailyNumber };
    if (order.status === target) return { ...base, status: target, changed: false };
    if (
      !canTransition(order.status, target) ||
      !ACTIVE_ORDER_STATUSES.includes(order.status as 'ASSIGNED')
    ) {
      return { ok: false, reason: 'STALE' };
    }

    const serviceOpen = await this.hours.isOpen();
    const moved = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.order.updateMany({
        where: { id: orderId, driverId, status: order.status },
        data: { status: target, statusChangedAt: new Date() },
      });
      if (count === 0) return false;
      await recordOrderEvent(tx, {
        orderId,
        fromStatus: order.status,
        toStatus: target,
        actorType: actor.type,
        actorId: actor.id,
        note: input.note,
      });
      if (target === 'COMPLETED') await releaseDriver(tx, driverId, new Date(), serviceOpen);
      return true;
    });
    if (!moved) return { ok: false, reason: 'STALE' };
    await this.publish(orderId, order.status, actor, target === 'COMPLETED', driverId);
    return { ...base, status: target, changed: true };
  }

  private async ownedOrder(
    driverId: string,
    orderId: string,
  ): Promise<
    { status: OrderStatus; dailyNumber: number } | { ok: false; reason: 'NOT_FOUND' | 'NOT_YOURS' }
  > {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { status: true, dailyNumber: true, driverId: true },
    });
    if (!order) return { ok: false, reason: 'NOT_FOUND' };
    if (order.driverId !== driverId) return { ok: false, reason: 'NOT_YOURS' };
    return order;
  }

  /** `actor` adalah pelaku di event realtime (driver atau admin); `driverId` driver yang statusnya ikut berubah. */
  private async publish(
    orderId: string,
    from: OrderStatus,
    actor: { id: string; name: string },
    driverChanged: boolean,
    driverId: string = actor.id,
  ): Promise<void> {
    this.orderRealtime.updated(await this.orders.getDetail(orderId), { from, actor });
    if (!driverChanged) return;
    const row = await this.prisma.driver.findUnique({
      where: { id: driverId },
      select: { id: true, workStatus: true, zoneId: true, readySince: true, lastActivityAt: true },
    });
    if (row) this.drivers.statusChanged(row);
  }

  /** Ronde baru untuk order yang ditinggalkan driver; bila gagal dibuka, dicatat agar tampil NO_DRIVER, bukan menggantung. */
  private async reopen(orderId: string): Promise<void> {
    try {
      await this.rounds.openRound({ orderId, actor: { type: 'SYSTEM' } });
    } catch {
      await this.rounds.recordGaveUp(orderId, 'Gagal membuka ronde setelah driver membatalkan');
      this.orderRealtime.updated(await this.orders.getDetail(orderId), {
        from: 'WAITING_DRIVER',
        actor: null,
      });
    }
  }
}

const STEP_NOTE: Readonly<Record<StatusStep, string>> = {
  otw: 'Driver berangkat menjemput (OTW)',
  pick: 'Driver menjemput customer',
  done: 'Driver menyelesaikan order',
};
