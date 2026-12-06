import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { envelope } from '../../../common/dto/envelope';

const ZONE_CODE_MAX_LENGTH = 4;
const ZONE_NAME_MAX_LENGTH = 100;
const MAX_NEIGHBORS = 50;

/** Kode singkat huruf besar/angka karena dipakai di callback_data tombol bot (maks 64 byte). */
const zoneCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(1)
  .max(ZONE_CODE_MAX_LENGTH)
  .regex(/^[A-Z0-9]+$/, 'hanya boleh huruf dan angka')
  .meta({ example: 'A' });

const zoneNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(ZONE_NAME_MAX_LENGTH)
  .meta({ example: 'Dusun Kaja' });

const neighborIdsSchema = z
  .array(z.string().min(1))
  .max(MAX_NEIGHBORS)
  .meta({ description: 'Id zona yang berbatasan langsung. Relasi otomatis dua arah.' });

const zoneItemSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  neighborIds: z.array(z.string()),
  landmarkCount: z.number().int().meta({ description: 'Jumlah patokan di zona ini' }),
});

const createZoneBodySchema = z.object({
  code: zoneCodeSchema,
  name: zoneNameSchema,
  neighborIds: neighborIdsSchema.default([]),
});

const updateZoneBodySchema = z
  .object({
    code: zoneCodeSchema.optional(),
    name: zoneNameSchema.optional(),
    neighborIds: neighborIdsSchema.optional().meta({
      description:
        'Mengganti seluruh set tetangga (bukan menambah). Kosongkan untuk menghapus semua.',
    }),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'minimal satu field harus diisi',
  });

export class CreateZoneBodyDto extends createZodDto(createZoneBodySchema) {}
export class UpdateZoneBodyDto extends createZodDto(updateZoneBodySchema) {}
export class ZoneResponseDto extends createZodDto(envelope(zoneItemSchema)) {}
export class ZoneListResponseDto extends createZodDto(envelope(z.array(zoneItemSchema))) {}

export type ZoneItem = z.infer<typeof zoneItemSchema>;
export type CreateZoneBody = z.infer<typeof createZoneBodySchema>;
export type UpdateZoneBody = z.infer<typeof updateZoneBodySchema>;
