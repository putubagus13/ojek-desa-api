import { BadRequestException, Injectable } from '@nestjs/common';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { DailyReportQuery, DriversReport, ReportRangeQuery, ShiftsReport } from './dto/reports.dto';
import { DailyReport, buildDailyReport } from './daily-report.rules';
import { DriverInterestRow, DriverOrderRow, buildDriverReport } from './driver-report.rules';
import { addDays, dateKeyOf, localDayStartUtc, localToday } from './report-dates';
import { ReportRange, resolveRange } from './report-range';
import { ConfirmRow, ShiftOrderRow, ShiftRow, buildShiftReport } from './shift-report.rules';

const MS_PER_SECOND = 1000;

/** Laporan baca-saja untuk OWNER/ADMIN (FR-RPT-01..03). Semua tanggal menurut `app.timezone`. */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async daily(query: DailyReportQuery): Promise<DailyReport> {
    const values = await this.settings.getValues();
    const timeZone = values['app.timezone'];
    const date = query.date ?? localToday(new Date(), timeZone);
    const orders = await this.prisma.order.findMany({
      where: { dateKey: dateKeyOf(date) },
      select: {
        status: true,
        service: true,
        createdAt: true,
        fare: true,
        pickupZone: { select: { id: true, code: true, name: true } },
      },
    });
    return buildDailyReport(
      date,
      timeZone,
      orders.map(({ pickupZone, ...row }) => ({ ...row, zone: pickupZone })),
    );
  }

  async drivers(query: ReportRangeQuery): Promise<DriversReport> {
    const timeZone = (await this.settings.getValues())['app.timezone'];
    const range = this.range(query, timeZone);
    const activity = await this.driverActivity(range, timeZone);
    const ids = new Set(
      [...activity.orders, ...activity.cancelledByDriver, ...activity.interests].map(
        (r) => r.driverId,
      ),
    );
    const drivers = await this.prisma.driver.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, name: true, plate: true },
    });
    return { ...range, timeZone, drivers: buildDriverReport({ drivers, ...activity }) };
  }

  async shifts(query: ReportRangeQuery): Promise<ShiftsReport> {
    const values = await this.settings.getValues();
    const timeZone = values['app.timezone'];
    const slowConfirmMin = values['report.slowConfirmMin'];
    const range = this.range(query, timeZone);
    const now = new Date();
    const data = await this.shiftActivity(range, timeZone, now);
    const rows = buildShiftReport({ ...data, slowConfirmMin, now });
    return {
      ...range,
      timeZone,
      slowConfirmMin,
      shifts: rows.map((row) => ({
        ...row,
        startedAt: row.startedAt.toISOString(),
        endedAt: row.endedAt ? row.endedAt.toISOString() : null,
      })),
    };
  }

  private async driverActivity(
    range: ReportRange,
    timeZone: string,
  ): Promise<{
    orders: DriverOrderRow[];
    cancelledByDriver: { driverId: string }[];
    interests: DriverInterestRow[];
  }> {
    const keys = { gte: dateKeyOf(range.from), lte: dateKeyOf(range.to) };
    const [start, end] = this.bounds(range, timeZone);
    const [orders, cancels, taps] = await Promise.all([
      this.prisma.order.findMany({
        where: { dateKey: keys, driverId: { not: null } },
        select: { driverId: true, status: true, rating: true },
      }),
      this.prisma.orderEvent.findMany({
        where: {
          actorType: 'DRIVER',
          toStatus: 'WAITING_DRIVER',
          createdAt: { gte: start, lt: end },
        },
        select: { actorId: true },
      }),
      this.prisma.dispatchInterest.findMany({
        where: { tappedAt: { gte: start, lt: end } },
        select: { driverId: true, tappedAt: true, round: { select: { opensAt: true } } },
      }),
    ]);
    return {
      orders: orders.flatMap((o) => (o.driverId ? [{ ...o, driverId: o.driverId }] : [])),
      cancelledByDriver: cancels.flatMap((c) => (c.actorId ? [{ driverId: c.actorId }] : [])),
      interests: taps.map((i) => ({
        driverId: i.driverId,
        responseSec: Math.round((i.tappedAt.getTime() - i.round.opensAt.getTime()) / MS_PER_SECOND),
      })),
    };
  }

  private async shiftActivity(
    range: ReportRange,
    timeZone: string,
    now: Date,
  ): Promise<{ shifts: ShiftRow[]; orders: ShiftOrderRow[]; confirms: ConfirmRow[] }> {
    const [start, end] = this.bounds(range, timeZone);
    const shifts = await this.shiftsStartedBetween(start, end);
    const lastEnd = shifts.reduce(
      (max, s) => Math.max(max, (s.endedAt ?? now).getTime()),
      start.getTime(),
    );
    const orders = await this.prisma.order.findMany({
      where: {
        createdById: { in: shifts.map((s) => s.user.id) },
        createdAt: { gte: start, lte: new Date(lastEnd) },
      },
      select: { id: true, createdById: true, createdAt: true, prepayRequired: true },
    });
    const events = await this.prisma.orderEvent.findMany({
      where: {
        orderId: { in: orders.map((o) => o.id) },
        toStatus: 'CONFIRMED',
        actorType: 'ADMIN',
      },
      orderBy: { createdAt: 'asc' },
      select: { orderId: true, createdAt: true },
    });
    return {
      shifts,
      orders,
      confirms: events.map((e) => ({ orderId: e.orderId, at: e.createdAt })),
    };
  }

  private shiftsStartedBetween(start: Date, end: Date): Promise<ShiftRow[]> {
    return this.prisma.adminShift.findMany({
      where: { startedAt: { gte: start, lt: end } },
      orderBy: { startedAt: 'asc' },
      select: {
        id: true,
        startedAt: true,
        endedAt: true,
        lateMinutes: true,
        user: { select: { id: true, name: true } },
      },
    });
  }

  private range(query: ReportRangeQuery, timeZone: string): ReportRange {
    const result = resolveRange(query, localToday(new Date(), timeZone));
    if (typeof result !== 'string') return result;
    throw new BadRequestException({
      code: ERROR_CODES.REPORT_RANGE_INVALID,
      message:
        result === 'ORDER'
          ? 'Tanggal awal tidak boleh setelah tanggal akhir'
          : 'Rentang laporan terlalu panjang (maksimal 93 hari)',
    });
  }

  /** Batas UTC [awal, akhir) dari rentang tanggal lokal, untuk data yang disimpan sebagai waktu UTC. */
  private bounds(range: ReportRange, timeZone: string): [Date, Date] {
    return [
      localDayStartUtc(range.from, timeZone),
      localDayStartUtc(addDays(range.to, 1), timeZone),
    ];
  }
}
