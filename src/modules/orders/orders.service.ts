import { Injectable } from '@nestjs/common';
import { Prisma, ServiceType } from '@prisma/client';
import { Paginated, toPaginated, toSkipTake } from '../../common/dto/pagination';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { PrismaService } from '../../prisma/prisma.service';
import { CustomersService } from '../customers/customers.service';
import { phoneSearchTerm } from '../customers/customers.rules';
import { SettingValues } from '../settings/settings.registry';
import { SettingsService } from '../settings/settings.service';
import { QuoteResult } from '../tariff/dto/tariff.dto';
import { TariffService } from '../tariff/tariff.service';
import {
  CreateOrderBody,
  ListOrdersQuery,
  OrderCard,
  OrderDetail,
  OrderEventItem,
  OrderMessageItem,
} from './dto/orders.dto';
import { allocateOrderNumber } from './order-numbering';
import { OrderRow, ORDER_INCLUDE, toOrderCard, toOrderDetail } from './order-mapper';
import { recordAdminEvent } from './order-events';
import { findOrderRow } from './order-lookup';
import { parseSchedule } from './order-schedule.parser';
import {
  OrderMessageInput,
  confirmationMessage,
  searchingDriverMessage,
  thanksMessage,
} from './order-messages';
import { CardAlert, cardAlert } from './order-alert.rules';
import { dateToDateKey, parseStatusList } from './order-query.rules';
import { OrderRealtimeService } from './order-realtime.service';
import { OrderRouteResolver, ResolvedRoute } from './order-route.resolver';
import { isPrepayRequired } from './prepay.rules';

/** Layanan yang melibatkan talangan belanja (PRD bagian 20). */
const TALANGAN_SERVICES: ReadonlySet<ServiceType> = new Set(['TITIP', 'MAKAN']);

function toWhere(query: ListOrdersQuery): Prisma.OrderWhereInput {
  const statuses = query.status ? parseStatusList(query.status) : null;
  const q = query.q?.trim();
  const phoneTerm = q ? phoneSearchTerm(q) : null;
  return {
    status: statuses ? { in: statuses } : undefined,
    dateKey: query.date ? (dateToDateKey(query.date) ?? undefined) : undefined,
    customerId: query.customerId,
    ...(q
      ? {
          OR: [
            { code: { contains: q } },
            { customer: { name: { contains: q, mode: 'insensitive' } } },
            ...(phoneTerm ? [{ customer: { phone: { contains: phoneTerm } } }] : []),
          ],
        }
      : {}),
  };
}

interface InsertContext {
  user: AuthenticatedUser;
  body: CreateOrderBody;
  route: ResolvedRoute;
  quote: QuoteResult;
  settings: SettingValues;
  scheduledAt: Date | null;
  now: Date;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly customers: CustomersService,
    private readonly routes: OrderRouteResolver,
    private readonly tariff: TariffService,
    private readonly settings: SettingsService,
    private readonly live: OrderRealtimeService,
  ) {}

  /**
   * Membuat order (FR-ORD-01, FR-ORD-02, FR-ORD-05). Tarif dan jarak disimpan sebagai snapshot.
   * Customer dibuat otomatis bila nomornya belum ada (FR-CUS-02).
   */
  async create(user: AuthenticatedUser, body: CreateOrderBody): Promise<OrderDetail> {
    const now = new Date();
    const scheduledAt =
      body.scheduledAt === undefined ? null : parseSchedule(body.scheduledAt, now);
    const route = await this.routes.resolve(body);
    const quote = await this.tariff.quote({
      service: body.service,
      distanceMeters: route.distanceMeters,
    });
    const settings = await this.settings.getValues();

    const id = await this.prisma.$transaction((tx) =>
      this.insertOrder(tx, { user, body, route, quote, settings, scheduledAt, now }),
    );
    const detail = await this.getDetail(id);
    this.live.created(detail);
    return detail;
  }

  async list(query: ListOrdersQuery): Promise<Paginated<OrderCard>> {
    const where = toWhere(query);
    const alerts = await this.alertContext();
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where,
        include: ORDER_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...toSkipTake(query),
      }),
      this.prisma.order.count({ where }),
    ]);
    return toPaginated(
      rows.map((row) => toOrderCard(row, alerts(row))),
      total,
      query,
    );
  }

  async getDetail(id: string): Promise<OrderDetail> {
    const row = await this.findRow(id);
    return toOrderDetail(row, (await this.alertContext())(row));
  }

  /** Riwayat perubahan status, terlama lebih dulu (FR-ORD-04). */
  async events(id: string): Promise<OrderEventItem[]> {
    await this.findRow(id);
    const rows = await this.prisma.orderEvent.findMany({
      where: { orderId: id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const actorIds = [
      ...new Set(rows.map((row) => row.actorId).filter((v): v is string => v !== null)),
    ];
    const users = await this.prisma.user.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, name: true },
    });
    const names = new Map(users.map((user) => [user.id, user.name]));

    return rows.map((row) => ({
      id: row.id,
      fromStatus: row.fromStatus,
      toStatus: row.toStatus,
      actorType: row.actorType,
      actor:
        row.actorId && names.has(row.actorId)
          ? { id: row.actorId, name: names.get(row.actorId) ?? '' }
          : null,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  /** Teks siap salin yang relevan untuk status order saat ini (FR-ORD-07). */
  async messages(id: string): Promise<OrderMessageItem[]> {
    const order = await this.findRow(id);
    const settings = await this.settings.getValues();
    const input: OrderMessageInput = {
      dailyNumber: order.dailyNumber,
      service: order.service,
      customerName: order.customer.name,
      pickupText: order.pickupText,
      dropText: order.dropText,
      distanceMeters: order.distanceMeters,
      fare: order.fare,
      scheduledAt: order.scheduledAt,
      prepayRequired: order.prepayRequired,
      talangan: TALANGAN_SERVICES.has(order.service)
        ? { fee: settings['tariff.talanganFee'], limit: settings['tariff.talanganLimit'] }
        : null,
      timeZone: settings['app.timezone'],
    };

    const messages: OrderMessageItem[] = [];
    if (order.status === 'NEW' || order.status === 'CONFIRMED') {
      messages.push({
        type: 'CONFIRMATION',
        title: 'Konfirmasi tarif',
        text: confirmationMessage(input),
      });
    }
    if (order.status === 'CONFIRMED' || order.status === 'WAITING_DRIVER') {
      messages.push({
        type: 'SEARCHING_DRIVER',
        title: 'Mencari driver',
        text: searchingDriverMessage(input),
      });
    }
    if (order.status === 'COMPLETED') {
      messages.push({ type: 'THANKS', title: 'Terima kasih', text: thanksMessage(input) });
    }
    return messages;
  }

  /** Bagian transaksi pembuatan order: nomor harian, customer, order, dan event pertama. */
  private async insertOrder(tx: Prisma.TransactionClient, ctx: InsertContext): Promise<string> {
    const { user, body, route, quote, settings, scheduledAt, now } = ctx;
    const number = await allocateOrderNumber(tx, now, settings['app.timezone']);
    const customer = await this.customers.findOrCreate(tx, body.customer);
    const order = await tx.order.create({
      data: {
        code: number.code,
        dateKey: number.dateKey,
        dailyNumber: number.dailyNumber,
        service: body.service,
        customerId: customer.id,
        ...route,
        fare: quote.fare,
        isOutOfZone: quote.isOutOfZone,
        estPurchase: body.estPurchase ?? null,
        prepayRequired: isPrepayRequired({
          service: body.service,
          estPurchase: body.estPurchase ?? null,
          customerMustPrepay: customer.mustPrepay,
          talanganLimit: settings['tariff.talanganLimit'],
        }),
        scheduledAt,
        note: body.note ?? null,
        createdById: user.id,
      },
    });
    await recordAdminEvent(tx, {
      orderId: order.id,
      fromStatus: null,
      toStatus: 'NEW',
      adminId: user.id,
      note: 'Order dibuat',
    });
    return order.id;
  }

  /** Pengaturan batas alert dibaca sekali, lalu dipakai untuk satu atau banyak order. */
  private async alertContext(): Promise<
    (row: Pick<OrderRow, 'status' | 'statusChangedAt' | 'dailyNumber'>) => CardAlert | null
  > {
    const settings = await this.settings.getValues();
    const now = new Date();
    const thresholds = {
      notHeadingMin: settings['alert.notHeadingMin'],
      noPickupMin: settings['alert.noPickupMin'],
    };
    return (row) => cardAlert(row, now, thresholds);
  }

  private findRow(id: string): Promise<OrderRow> {
    return findOrderRow(this.prisma, id);
  }
}
