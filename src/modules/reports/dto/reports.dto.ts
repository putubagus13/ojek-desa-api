import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { envelope } from '../../../common/dto/envelope';
import { isRealDate } from '../report-dates';

const dateSchema = (description: string): z.ZodString =>
  z
    .string()
    .refine(isRealDate, { message: 'harus tanggal nyata berformat YYYY-MM-DD' })
    .meta({ description, example: '2026-12-07' });

const dailyQuerySchema = z.strictObject({
  date: dateSchema('Tanggal menurut zona waktu aplikasi; bawaan hari ini').optional(),
});

const rangeQuerySchema = z.strictObject({
  from: dateSchema('Tanggal awal (termasuk); bawaan 6 hari sebelum `to`').optional(),
  to: dateSchema('Tanggal akhir (termasuk); bawaan hari ini').optional(),
});

const statusCounts = z.record(z.string(), z.number().int());

const dailyReportSchema = z.object({
  date: z.string(),
  timeZone: z.string(),
  totals: z.object({
    orders: z.number().int(),
    completed: z.number().int(),
    cancelled: z.number().int(),
    inProgress: z.number().int(),
    completedFare: z.number().int().meta({ description: 'Jumlah tarif order selesai (rupiah)' }),
  }),
  byStatus: statusCounts,
  byService: statusCounts,
  byHour: z.array(z.object({ hour: z.number().int(), orders: z.number().int() })),
  byZone: z.array(
    z.object({
      zoneId: z.string(),
      code: z.string(),
      name: z.string(),
      orders: z.number().int(),
    }),
  ),
});

const driverRowSchema = z.object({
  driverId: z.string(),
  name: z.string(),
  plate: z.string(),
  orders: z.number().int().meta({ description: 'Order yang dipegang driver pada periode' }),
  completed: z.number().int(),
  cancelledByDriver: z.number().int(),
  ratingAverage: z.number().nullable().meta({ description: 'Rata-rata rating 1–5 (2 desimal)' }),
  ratingCount: z.number().int(),
  interests: z.number().int().meta({ description: 'Berapa kali menekan AMBIL' }),
  avgResponseSec: z
    .number()
    .int()
    .nullable()
    .meta({ description: 'Rata-rata detik sejak ronde dibuka' }),
});

const driversReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  timeZone: z.string(),
  drivers: z.array(driverRowSchema),
});

const shiftRowSchema = z.object({
  shiftId: z.string(),
  user: z.object({ id: z.string(), name: z.string() }),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  lateMinutes: z.number().int(),
  ordersCreated: z.number().int(),
  confirmedOrders: z.number().int(),
  avgConfirmSec: z.number().int().nullable(),
  slowConfirmations: z
    .number()
    .int()
    .meta({ description: 'Konfirmasi lebih lambat dari `report.slowConfirmMin`' }),
});

const shiftsReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  timeZone: z.string(),
  slowConfirmMin: z.number().int(),
  shifts: z.array(shiftRowSchema),
});

export class DailyReportQueryDto extends createZodDto(dailyQuerySchema) {}
export class ReportRangeQueryDto extends createZodDto(rangeQuerySchema) {}
export class DailyReportResponseDto extends createZodDto(envelope(dailyReportSchema)) {}
export class DriversReportResponseDto extends createZodDto(envelope(driversReportSchema)) {}
export class ShiftsReportResponseDto extends createZodDto(envelope(shiftsReportSchema)) {}

export type DailyReportQuery = z.infer<typeof dailyQuerySchema>;
export type ReportRangeQuery = z.infer<typeof rangeQuerySchema>;
export type DriversReport = z.infer<typeof driversReportSchema>;
export type ShiftsReport = z.infer<typeof shiftsReportSchema>;
