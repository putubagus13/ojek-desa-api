import { ConflictException, Injectable } from '@nestjs/common';
import { OrderStatus, Prisma } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { PrismaService } from '../../prisma/prisma.service';
import { CancelOrderBody, OrderDetail } from './dto/orders.dto';
import { recordAdminEvent } from './order-events';
import { findOrderRow } from './order-lookup';
import { OrderRealtimeService } from './order-realtime.service';
import { ServiceHoursService } from '../service-hours/service-hours.service';
import { OrderReleaseService, ReleaseEffects } from './order-release.service';
import { OrdersService } from './orders.service';
import { canCancel, canTransition, isEditable } from './order-status.rules';

const conflict = (code: string, message: string): ConflictException =>
  new ConflictException({ code, message });

/** Dua admin menekan aksi bersamaan: yang kedua mendapati status sudah berubah. */
const statusChanged = (): ConflictException =>
  conflict(ERROR_CODES.ORDER_STATUS_INVALID, 'Status order baru saja berubah, muat ulang');

interface StatusChange {
  note: string;
  cancelReason?: string;
  /** Syarat tambahan pada UPDATE selain status asal. */
  guard?: Prisma.OrderWhereInput;
  /** Pekerjaan tambahan di transaksi yang sama (mis. melepas driver saat pembatalan). */
  inTransaction?: (tx: Prisma.TransactionClient) => Promise<void>;
}

/**
 * Aksi admin yang memindahkan status order atau mengubah penanda transfer (FR-ORD-03..06).
 * Setiap perubahan memakai `updateMany` bersyarat status lalu mengecek `count`, sehingga dua
 * permintaan serentak tidak saling menimpa, dan mencatat `OrderEvent` dalam transaksi yang sama.
 */
@Injectable()
export class OrderActionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly live: OrderRealtimeService,
    private readonly release: OrderReleaseService,
    private readonly hours: ServiceHoursService,
  ) {}

  /** NEW → CONFIRMED. Order yang terkunci menunggu transfer tidak bisa dikonfirmasi (FR-ORD-05). */
  async confirm(user: AuthenticatedUser, id: string): Promise<OrderDetail> {
    const order = await findOrderRow(this.prisma, id);
    if (!canTransition(order.status, 'CONFIRMED')) {
      throw conflict(
        ERROR_CODES.ORDER_STATUS_INVALID,
        `Order berstatus ${order.status} tidak bisa dikonfirmasi`,
      );
    }
    if (order.prepayRequired && !order.prepaidConfirmed) {
      throw conflict(
        ERROR_CODES.PREPAY_REQUIRED,
        'Order ini wajib transfer dulu. Centang "transfer diterima" sebelum mengonfirmasi',
      );
    }
    return this.moveStatus(user, order.id, order.status, 'CONFIRMED', {
      note: 'Order dikonfirmasi',
      // Dicek lagi di UPDATE: perubahan serentak tidak boleh meloloskan order yang baru terkunci.
      guard: { OR: [{ prepayRequired: false }, { prepaidConfirmed: true }] },
    });
  }

  /** Admin menandai transfer customer sudah diterima; membuka kunci order (FR-ORD-05). */
  async markPrepaid(user: AuthenticatedUser, id: string): Promise<OrderDetail> {
    const order = await findOrderRow(this.prisma, id);
    if (!isEditable(order.status)) {
      throw conflict(
        ERROR_CODES.ORDER_STATUS_INVALID,
        `Order berstatus ${order.status} tidak bisa lagi menerima konfirmasi transfer`,
      );
    }
    if (!order.prepayRequired) {
      throw conflict(ERROR_CODES.PREPAY_NOT_REQUIRED, 'Order ini tidak wajib transfer');
    }
    if (order.prepaidConfirmed) return this.orders.getDetail(id);

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.order.updateMany({
        where: { id: order.id, status: order.status, prepaidConfirmed: false },
        data: { prepaidConfirmed: true },
      });
      if (count === 0) throw statusChanged();
      await recordAdminEvent(tx, {
        orderId: order.id,
        fromStatus: order.status,
        toStatus: order.status,
        adminId: user.id,
        note: 'Transfer diterima',
      });
    });
    return this.publish(user, id, order.status);
  }

  /** Pembatalan wajib beralasan dan hanya sebelum ON_TRIP (FR-ORD-06). */
  async cancel(user: AuthenticatedUser, id: string, body: CancelOrderBody): Promise<OrderDetail> {
    const order = await findOrderRow(this.prisma, id);
    if (!canCancel(order.status)) {
      throw conflict(
        ERROR_CODES.ORDER_NOT_CANCELLABLE,
        `Order berstatus ${order.status} tidak bisa dibatalkan`,
      );
    }
    let effects: ReleaseEffects | null = null;
    const serviceOpen = await this.hours.isOpen();
    const detail = await this.moveStatus(user, order.id, order.status, 'CANCELLED', {
      note: body.reason,
      cancelReason: body.reason,
      inTransaction: async (tx) => {
        effects = await this.release.releaseInTransaction(tx, order, new Date(), serviceOpen);
      },
    });
    if (effects) await this.release.notify(order.dailyNumber, effects);
    return detail;
  }

  private async moveStatus(
    user: AuthenticatedUser,
    id: string,
    from: OrderStatus,
    to: OrderStatus,
    change: StatusChange,
  ): Promise<OrderDetail> {
    const { note, cancelReason, guard, inTransaction } = change;
    await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const { count } = await tx.order.updateMany({
        where: { id, status: from, ...guard },
        data: {
          status: to,
          statusChangedAt: new Date(),
          ...(cancelReason ? { cancelReason } : {}),
        },
      });
      if (count === 0) throw statusChanged();
      await recordAdminEvent(tx, {
        orderId: id,
        fromStatus: from,
        toStatus: to,
        adminId: user.id,
        note,
      });
      await inTransaction?.(tx);
    });
    return this.publish(user, id, from);
  }

  /** Setelah commit: baca keadaan terbaru, kabarkan dashboard, lalu kembalikan sebagai respons. */
  private async publish(
    user: AuthenticatedUser,
    id: string,
    from: OrderStatus,
  ): Promise<OrderDetail> {
    const detail = await this.orders.getDetail(id);
    this.live.updated(detail, { from, actor: user });
    return detail;
  }
}
