import { DriverAccountStatus, DriverWorkStatus } from '@prisma/client';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { envelope, paginatedEnvelope } from '../../../common/dto/envelope';
import { paginationQuerySchema } from '../../../common/dto/pagination';
import { phoneInputSchema } from '../../customers/dto/customers.dto';
import { normalizePlate } from '../driver-fields';

const NAME_MAX_LENGTH = 100;
const VEHICLE_MAX_LENGTH = 100;
const SEARCH_MAX_LENGTH = 50;

const plateSchema = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .refine((value) => normalizePlate(value) !== null, {
    message: 'bukan plat nomor Indonesia yang valid (contoh: DK 1234 AB)',
  })
  .meta({ example: 'DK 1234 AB' });
const nameSchema = z.string().trim().min(1).max(NAME_MAX_LENGTH);
const vehicleSchema = z
  .string()
  .trim()
  .min(1)
  .max(VEHICLE_MAX_LENGTH)
  .meta({ example: 'Honda Beat 2021' });

const zoneRefSchema = z.object({ id: z.string(), code: z.string(), name: z.string() });
const accountStatusSchema = z.enum(DriverAccountStatus);
const workStatusSchema = z.enum(DriverWorkStatus);

const photoUrlSchema = z.string().nullable().meta({
  description:
    'Path API foto driver (butuh token, jadi ambil sebagai blob; bukan URL publik). null bila belum ada foto.',
  example: '/api/v1/drivers/clx123/photo',
});

const driverItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  phone: z.string().meta({ description: 'Format 62xxxxxxxxxx' }),
  vehicle: z.string(),
  plate: z.string(),
  photoUrl: photoUrlSchema,
  accountStatus: accountStatusSchema,
  workStatus: workStatusSchema,
  zone: zoneRefSchema.nullable(),
  linked: z.boolean().meta({ description: 'Sudah menaut akun Telegram' }),
  activationExpiresAt: z.iso.datetime().nullable().meta({
    description: 'Ada link aktivasi yang masih berlaku sampai waktu ini; selain itu null',
  }),
  lastActivityAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

const liveDriverSchema = z.object({
  id: z.string(),
  name: z.string(),
  vehicle: z.string(),
  plate: z.string(),
  photoUrl: photoUrlSchema,
  workStatus: workStatusSchema,
  zone: zoneRefSchema.nullable(),
  headingToZone: z.boolean(),
  readySince: z.iso.datetime().nullable(),
  waitingMinutes: z
    .number()
    .int()
    .nullable()
    .meta({ description: 'Lama READY menunggu order; null bila tidak sedang READY' }),
  lastActivityAt: z.iso.datetime().nullable(),
  todayOrders: z
    .number()
    .int()
    .meta({ description: 'Order hari ini (menurut app.timezone) yang ditetapkan ke driver ini' }),
});

const createDriverBodySchema = z.strictObject({
  name: nameSchema,
  phone: phoneInputSchema,
  vehicle: vehicleSchema,
  plate: plateSchema,
});

const updateDriverBodySchema = z
  .strictObject({
    name: nameSchema.optional(),
    phone: phoneInputSchema.optional(),
    vehicle: vehicleSchema.optional(),
    plate: plateSchema.optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'minimal satu field harus diisi',
  });

const listDriversQuerySchema = paginationQuerySchema.extend({
  accountStatus: accountStatusSchema.optional(),
  workStatus: workStatusSchema.optional(),
  q: z
    .string()
    .trim()
    .max(SEARCH_MAX_LENGTH)
    .optional()
    .meta({ description: 'Nama, nomor WhatsApp, atau plat' }),
});

const activationLinkSchema = z.object({
  link: z.string().meta({
    description:
      'Tautan `https://t.me/<bot>?start=<kode>`. Rahasia: hanya tampil sekali, berlaku 24 jam, sekali pakai.',
  }),
  qrCode: z.string().meta({
    description: 'Gambar QR (PNG) dalam base64 sebagai data URL, siap dipakai di `<img src>`',
    example: 'data:image/png;base64,iVBORw0KGgo…',
  }),
  expiresAt: z.iso.datetime(),
});

/** Bagian berkas unggahan (multer, penyimpanan memori) yang dipakai; tidak bergantung pada tipe global multer. */
export interface UploadedImage {
  buffer: Buffer;
}

export class CreateDriverBodyDto extends createZodDto(createDriverBodySchema) {}
export class UpdateDriverBodyDto extends createZodDto(updateDriverBodySchema) {}
export class ListDriversQueryDto extends createZodDto(listDriversQuerySchema) {}
export class DriverResponseDto extends createZodDto(envelope(driverItemSchema)) {}
export class DriverListResponseDto extends createZodDto(paginatedEnvelope(driverItemSchema)) {}
export class LiveDriversResponseDto extends createZodDto(envelope(z.array(liveDriverSchema))) {}
export class ActivationLinkResponseDto extends createZodDto(envelope(activationLinkSchema)) {}

export type CreateDriverBody = z.infer<typeof createDriverBodySchema>;
export type UpdateDriverBody = z.infer<typeof updateDriverBodySchema>;
export type ListDriversQuery = z.infer<typeof listDriversQuerySchema>;
export type DriverItem = z.infer<typeof driverItemSchema>;
export type LiveDriver = z.infer<typeof liveDriverSchema>;
export type ActivationLink = z.infer<typeof activationLinkSchema>;
