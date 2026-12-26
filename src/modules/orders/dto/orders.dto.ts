import { OrderStatus } from '@prisma/client';
import { MAX_RATING, MIN_RATING } from '../order-rating.rules';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { MAX_DISTANCE_METERS } from '../../../common/constants/validation.constants';
import { envelope, paginatedEnvelope } from '../../../common/dto/envelope';
import { paginationQuerySchema } from '../../../common/dto/pagination';
import { MAX_LATITUDE, MAX_LONGITUDE } from '../../../common/utils/coordinates';
import { phoneInputSchema } from '../../customers/dto/customers.dto';
import { dateToDateKey, parseStatusList } from '../order-query.rules';
import { hasPairedCoordinates } from '../order-route.rules';

const MAX_TEXT_LENGTH = 200;
const MAX_NOTE_LENGTH = 500;
const MAX_ESTIMATE = 100_000_000;
const SEARCH_MAX_LENGTH = 50;

/** Layanan MVP (PRD 3.1). MAKAN dan SEKOLAH (M2) belum bisa dipesan. */
export const ORDERABLE_SERVICES = ['OJEK', 'ANTAR', 'TITIP'] as const;
const orderableServiceSchema = z.enum(ORDERABLE_SERVICES);

const freeTextSchema = z.string().trim().min(1).max(MAX_TEXT_LENGTH);

/** Pin peta titik bebas dari link peta (FR-ORD-11). Berpasangan; patokan tidak membawanya. */
const pinFields = {
  lat: z.number().min(-MAX_LATITUDE).max(MAX_LATITUDE).optional().meta({ example: -5.230958 }),
  lng: z.number().min(-MAX_LONGITUDE).max(MAX_LONGITUDE).optional().meta({ example: 105.820786 }),
};
const PAIR_MESSAGE = { message: 'lat dan lng harus diisi berpasangan' };

/** Jemput: patokan, atau titik bebas (teks + zona, karena zona menentukan driver yang dipanggil). */
const pickupSchema = z.union([
  z.strictObject({ landmarkId: z.string().min(1) }),
  z
    .strictObject({ text: freeTextSchema, zoneId: z.string().min(1), ...pinFields })
    .refine(hasPairedCoordinates, PAIR_MESSAGE),
]);
const dropSchema = z.union([
  z.strictObject({ landmarkId: z.string().min(1) }),
  z.strictObject({ text: freeTextSchema, ...pinFields }).refine(hasPairedCoordinates, PAIR_MESSAGE),
]);

export const routeFields = {
  pickup: pickupSchema.meta({
    description:
      'Patokan (`{ landmarkId }`) atau titik bebas (`{ text, zoneId }`, opsional `lat` + `lng` dari link peta)',
  }),
  drop: dropSchema.meta({
    description:
      'Patokan (`{ landmarkId }`) atau titik bebas (`{ text }`, opsional `lat` + `lng` dari link peta)',
  }),
  distanceMeters: z.number().int().min(0).max(MAX_DISTANCE_METERS).optional().meta({
    description: 'Wajib bila jemput atau tujuan titik bebas; dilarang bila keduanya patokan.',
  }),
};

/** Jarak manual wajib untuk titik bebas dan terlarang bila jemput dan tujuan sama-sama patokan. */
export function distanceMatchesRoute(route: {
  pickup: object;
  drop: object;
  distanceMeters?: number;
}): boolean {
  const bothLandmarks = 'landmarkId' in route.pickup && 'landmarkId' in route.drop;
  return bothLandmarks ? route.distanceMeters === undefined : route.distanceMeters !== undefined;
}

const DISTANCE_MESSAGE = {
  path: ['distanceMeters'],
  message: 'wajib untuk titik bebas dan tidak boleh diisi bila jemput dan tujuan sama-sama patokan',
};

const createOrderBodySchema = z
  .object({
    service: orderableServiceSchema.meta({ example: 'OJEK' }),
    customer: z.object({
      phone: phoneInputSchema,
      name: z.string().trim().min(1).max(100).optional(),
    }),
    ...routeFields,
    scheduledAt: z.iso
      .datetime({ offset: true })
      .optional()
      .meta({ description: 'Waktu jemput terjadwal (ISO 8601, di masa depan, maks. 30 hari)' }),
    note: z.string().trim().min(1).max(MAX_NOTE_LENGTH).optional(),
    estPurchase: z.number().int().min(0).max(MAX_ESTIMATE).optional().meta({
      description: 'Perkiraan belanja (rupiah). Hanya untuk TITIP.',
    }),
  })
  .refine(distanceMatchesRoute, DISTANCE_MESSAGE)
  .refine((body) => body.estPurchase === undefined || body.service === 'TITIP', {
    path: ['estPurchase'],
    message: 'hanya untuk layanan TITIP',
  });

/** Jemput, tujuan, dan jarak diubah bersamaan (jarak mengikuti aturan yang sama dengan pembuatan order). */
function routeEditIsComplete(body: {
  pickup?: object;
  drop?: object;
  distanceMeters?: number;
}): boolean {
  if (body.pickup && body.drop) {
    return distanceMatchesRoute({
      pickup: body.pickup,
      drop: body.drop,
      distanceMeters: body.distanceMeters,
    });
  }
  return body.pickup === undefined && body.drop === undefined && body.distanceMeters === undefined;
}

const updateOrderBodySchema = z
  .strictObject({
    service: orderableServiceSchema.optional(),
    pickup: routeFields.pickup.optional(),
    drop: routeFields.drop.optional(),
    distanceMeters: routeFields.distanceMeters,
    scheduledAt: z.iso
      .datetime({ offset: true })
      .nullable()
      .optional()
      .meta({ description: 'Waktu jemput terjadwal baru; `null` menghapus jadwal' }),
    note: z.string().trim().min(1).max(MAX_NOTE_LENGTH).nullable().optional(),
    estPurchase: z.number().int().min(0).max(MAX_ESTIMATE).nullable().optional().meta({
      description: 'Perkiraan belanja baru (hanya TITIP); `null` menghapusnya',
    }),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'minimal satu field harus diisi',
  })
  .refine(routeEditIsComplete, {
    path: ['pickup'],
    message:
      'jemput, tujuan, dan jarak diubah bersamaan; jarak wajib untuk titik bebas dan dilarang bila keduanya patokan',
  });

const cancelOrderBodySchema = z.strictObject({
  reason: z.string().trim().min(1).max(MAX_NOTE_LENGTH).meta({ example: 'Customer membatalkan' }),
});

const rateOrderBodySchema = z.strictObject({
  rating: z
    .number()
    .int()
    .min(MIN_RATING)
    .max(MAX_RATING)
    .meta({ description: 'Penilaian customer 1–5', example: 5 }),
});

const statusListSchema = z
  .string()
  .refine((value) => parseStatusList(value) !== null, {
    message: 'harus daftar status yang dikenal dipisah koma, mis. NEW,CONFIRMED',
  })
  .meta({ example: 'NEW,CONFIRMED' });

const listOrdersQuerySchema = paginationQuerySchema.extend({
  status: statusListSchema.optional(),
  date: z
    .string()
    .refine((value) => dateToDateKey(value) !== null, {
      message: 'harus tanggal YYYY-MM-DD yang valid',
    })
    .optional()
    .meta({ description: 'Tanggal order menurut zona waktu aplikasi', example: '2026-12-07' }),
  customerId: z.string().optional(),
  driverId: z.string().optional().meta({ description: 'Order yang sekarang dipegang driver ini' }),
  q: z.string().trim().max(SEARCH_MAX_LENGTH).optional().meta({
    description: 'Kode/nomor order (mis. `027`), nomor WhatsApp, atau nama customer',
  }),
});

const orderStatusSchema = z.enum(OrderStatus);

const orderAlertSchema = z.object({
  type: z.enum(['NOT_HEADING', 'NO_PICKUP', 'NO_DRIVER']),
  minutes: z.number().int().meta({ description: 'Sudah berapa menit di status ini' }),
  message: z.string(),
});

const orderCardSchema = z.object({
  id: z.string(),
  code: z.string().meta({ example: '261207-027' }),
  dailyNumber: z.number().int().meta({ description: 'Tampil sebagai #027', example: 27 }),
  service: z.enum(['OJEK', 'ANTAR', 'TITIP', 'MAKAN', 'SEKOLAH']),
  status: orderStatusSchema,
  statusChangedAt: z.iso
    .datetime()
    .meta({ description: 'Sejak kapan di status ini (untuk timer)' }),
  customer: z.object({ id: z.string(), name: z.string().nullable(), phone: z.string() }),
  pickup: z.object({
    landmarkId: z.string().nullable(),
    text: z.string(),
    zoneId: z.string(),
    lat: z.number().nullable().meta({ description: 'Pin peta titik bebas; null bila tanpa pin' }),
    lng: z.number().nullable(),
  }),
  drop: z.object({
    landmarkId: z.string().nullable(),
    text: z.string(),
    lat: z.number().nullable().meta({ description: 'Pin peta titik bebas; null bila tanpa pin' }),
    lng: z.number().nullable(),
  }),
  distanceMeters: z.number().int(),
  fare: z.number().int().meta({ description: 'Tarif (snapshot saat order dibuat/diubah)' }),
  isOutOfZone: z.boolean(),
  estPurchase: z.number().int().nullable(),
  prepayRequired: z.boolean(),
  prepaidConfirmed: z.boolean(),
  locked: z.boolean().meta({
    description: 'Wajib transfer dan belum dikonfirmasi: belum bisa dikonfirmasi/diproses',
  }),
  scheduledAt: z.iso.datetime().nullable(),
  note: z.string().nullable(),
  driver: z
    .object({ id: z.string(), name: z.string(), plate: z.string() })
    .nullable()
    .meta({ description: 'Driver yang ditetapkan; null sebelum ASSIGNED' }),
  round: z
    .object({
      id: z.string(),
      attempt: z.number().int().meta({ description: '1 = ronde pertama, 2 = ronde ulang' }),
      closesAt: z.iso.datetime().nullable(),
      interestCount: z.number().int(),
    })
    .nullable()
    .meta({
      description:
        'Ronde dispatch yang sedang terbuka (untuk timer jendela minat); selain itu null',
    }),
  alert: orderAlertSchema.nullable().meta({
    description: 'Tanda bahaya bila order terlalu lama di status ini (FR-ORD-09); selain itu null',
  }),
  createdAt: z.iso.datetime(),
});

const orderDetailSchema = orderCardSchema.extend({
  cancelReason: z.string().nullable(),
  rating: z
    .number()
    .int()
    .nullable()
    .meta({ description: 'Penilaian customer 1–5; null bila belum dinilai (hanya order selesai)' }),
  createdBy: z.object({ id: z.string(), name: z.string() }),
  driverPhone: z
    .string()
    .nullable()
    .meta({ description: 'Nomor WhatsApp driver (untuk menelepon bila bot bermasalah)' }),
});

const orderEventSchema = z.object({
  id: z.string(),
  fromStatus: orderStatusSchema.nullable(),
  toStatus: orderStatusSchema,
  actorType: z.enum(['ADMIN', 'DRIVER', 'BOT', 'SYSTEM']),
  actor: z.object({ id: z.string(), name: z.string() }).nullable(),
  note: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

const orderMessagesSchema = z.array(
  z.object({
    type: z.enum(['CONFIRMATION', 'SEARCHING_DRIVER', 'DRIVER_INFO', 'DRIVER_CHANGED', 'THANKS']),
    title: z.string().meta({ example: 'Konfirmasi tarif' }),
    text: z.string().meta({ description: 'Siap disalin ke WhatsApp' }),
  }),
);

export class CreateOrderBodyDto extends createZodDto(createOrderBodySchema) {}
export class UpdateOrderBodyDto extends createZodDto(updateOrderBodySchema) {}
export class CancelOrderBodyDto extends createZodDto(cancelOrderBodySchema) {}
export class RateOrderBodyDto extends createZodDto(rateOrderBodySchema) {}
export class ListOrdersQueryDto extends createZodDto(listOrdersQuerySchema) {}
export class OrderResponseDto extends createZodDto(envelope(orderDetailSchema)) {}
export class OrderListResponseDto extends createZodDto(paginatedEnvelope(orderCardSchema)) {}
export class OrderEventsResponseDto extends createZodDto(envelope(z.array(orderEventSchema))) {}
export class OrderMessagesResponseDto extends createZodDto(envelope(orderMessagesSchema)) {}

export type CreateOrderBody = z.infer<typeof createOrderBodySchema>;
export type UpdateOrderBody = z.infer<typeof updateOrderBodySchema>;
export type CancelOrderBody = z.infer<typeof cancelOrderBodySchema>;
export type RateOrderBody = z.infer<typeof rateOrderBodySchema>;
export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;
export type OrderCard = z.infer<typeof orderCardSchema>;
export type OrderDetail = z.infer<typeof orderDetailSchema>;
export type OrderEventItem = z.infer<typeof orderEventSchema>;
export type OrderMessageItem = z.infer<typeof orderMessagesSchema>[number];
