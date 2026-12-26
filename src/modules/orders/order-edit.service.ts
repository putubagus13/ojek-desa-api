import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { TariffService } from '../tariff/tariff.service';
import { OrderDetail, UpdateOrderBody } from './dto/orders.dto';
import {
  OrderEditable,
  changedFields,
  nextPrepaidConfirmed,
  requiresReconfirmation,
} from './order-edit.rules';
import { recordAdminEvent } from './order-events';
import { findOrderRow } from './order-lookup';
import { OrderRow } from './order-mapper';
import { OrderRealtimeService } from './order-realtime.service';
import { OrdersService } from './orders.service';
import { OrderRouteResolver } from './order-route.resolver';
import { parseSchedule } from './order-schedule.parser';
import { isEditable } from './order-status.rules';
import { isPrepayRequired } from './prepay.rules';

/** Hasil pengubahan: nilai kolom baru + keadaan editable sesudahnya (untuk dibandingkan). */
interface EditPlan {
  data: Prisma.OrderUncheckedUpdateInput;
  after: OrderEditable;
}

const toEditable = (row: OrderRow): OrderEditable => row;

/**
 * Mengubah order sebelum dispatch dimulai (FR-ORD-01, FR-ORD-03). Tarif hanya dihitung ulang bila
 * layanan atau jarak berubah, supaya mengubah catatan tidak diam-diam memakai tarif terbaru.
 */
@Injectable()
export class OrderEditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly routes: OrderRouteResolver,
    private readonly tariff: TariffService,
    private readonly settings: SettingsService,
    private readonly orders: OrdersService,
    private readonly live: OrderRealtimeService,
  ) {}

  async update(user: AuthenticatedUser, id: string, body: UpdateOrderBody): Promise<OrderDetail> {
    const before = await findOrderRow(this.prisma, id);
    if (!isEditable(before.status)) {
      throw new ConflictException({
        code: ERROR_CODES.ORDER_NOT_EDITABLE,
        message: `Order berstatus ${before.status} tidak bisa diubah`,
      });
    }
    const plan = await this.plan(before, body);
    const changed = changedFields(toEditable(before), plan.after);
    if (changed.length === 0) return this.orders.getDetail(id);

    const reconfirm = before.status === 'CONFIRMED' && requiresReconfirmation(before, plan.after);
    const toStatus = reconfirm ? 'NEW' : before.status;
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.order.updateMany({
        where: { id, status: before.status },
        data: {
          ...plan.data,
          ...(reconfirm ? { status: toStatus, statusChangedAt: new Date() } : {}),
        },
      });
      if (count === 0) {
        throw new ConflictException({
          code: ERROR_CODES.ORDER_STATUS_INVALID,
          message: 'Status order baru saja berubah, muat ulang',
        });
      }
      await recordAdminEvent(tx, {
        orderId: id,
        fromStatus: before.status,
        toStatus,
        adminId: user.id,
        note: `Order diubah (${changed.join(', ')})${reconfirm ? '; perlu konfirmasi ulang' : ''}`,
      });
    });
    const detail = await this.orders.getDetail(id);
    this.live.updated(detail, { from: before.status, actor: user });
    return detail;
  }

  private async plan(before: OrderRow, body: UpdateOrderBody): Promise<EditPlan> {
    const service = body.service ?? before.service;
    const route =
      body.pickup && body.drop
        ? await this.routes.resolve({ ...body, pickup: body.pickup, drop: body.drop })
        : null;
    const distanceMeters = route?.distanceMeters ?? before.distanceMeters;
    const estPurchase = this.resolveEstPurchase(service, body.estPurchase, before.estPurchase);
    const quote =
      service !== before.service || distanceMeters !== before.distanceMeters
        ? await this.tariff.quote({ service, distanceMeters })
        : { fare: before.fare, isOutOfZone: before.isOutOfZone };
    const scheduledAt = this.resolveSchedule(body.scheduledAt, before.scheduledAt);
    const prepayRequired = await this.prepayRequired(before, service, estPurchase);

    const after: OrderEditable = {
      service,
      pickupText: route?.pickupText ?? before.pickupText,
      dropText: route?.dropText ?? before.dropText,
      distanceMeters,
      fare: quote.fare,
      scheduledAt,
      estPurchase,
      note: body.note === undefined ? before.note : body.note,
      prepayRequired,
      prepaidConfirmed: before.prepaidConfirmed,
      pickupLat: route ? route.pickupLat : before.pickupLat,
      pickupLng: route ? route.pickupLng : before.pickupLng,
      dropLat: route ? route.dropLat : before.dropLat,
      dropLng: route ? route.dropLng : before.dropLng,
    };
    const prepaidConfirmed = nextPrepaidConfirmed(toEditable(before), after);
    return {
      after: { ...after, prepaidConfirmed },
      data: { ...route, ...after, prepaidConfirmed, isOutOfZone: quote.isOutOfZone },
    };
  }

  /** Perkiraan belanja hanya untuk TITIP: pindah ke layanan lain menghapusnya, mengisinya di sana ditolak. */
  private resolveEstPurchase(
    service: OrderRow['service'],
    requested: number | null | undefined,
    current: number | null,
  ): number | null {
    if (service !== 'TITIP') {
      if (typeof requested === 'number') {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'estPurchase hanya untuk layanan TITIP',
        });
      }
      return null;
    }
    return requested === undefined ? current : requested;
  }

  private resolveSchedule(requested: string | null | undefined, current: Date | null): Date | null {
    if (requested === undefined) return current;
    return requested === null ? null : parseSchedule(requested, new Date());
  }

  private async prepayRequired(
    before: OrderRow,
    service: OrderRow['service'],
    estPurchase: number | null,
  ): Promise<boolean> {
    const [customer, settings] = await Promise.all([
      this.prisma.customer.findUniqueOrThrow({
        where: { id: before.customerId },
        select: { mustPrepay: true },
      }),
      this.settings.getValues(),
    ]);
    return isPrepayRequired({
      service,
      estPurchase,
      customerMustPrepay: customer.mustPrepay,
      talanganLimit: settings['tariff.talanganLimit'],
    });
  }
}
