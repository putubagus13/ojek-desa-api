import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { envelope } from '../../../common/dto/envelope';

const NAME_MAX_LENGTH = 100;
const SEARCH_MAX_LENGTH = 50;

const nameSchema = z.string().trim().min(1).max(NAME_MAX_LENGTH).meta({ example: 'Pasar Desa' });
const latSchema = z
  .number()
  .min(-90)
  .max(90)
  .meta({ description: 'Lintang (derajat desimal)', example: -8.4095 });
const lngSchema = z
  .number()
  .min(-180)
  .max(180)
  .meta({ description: 'Bujur (derajat desimal)', example: 115.1889 });

const landmarkItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  lat: z.number(),
  lng: z.number(),
  zoneId: z.string(),
  zoneCode: z.string().meta({ example: 'A' }),
});

const createLandmarkBodySchema = z.object({
  name: nameSchema,
  lat: latSchema,
  lng: lngSchema,
  zoneId: z.string().min(1),
});

const updateLandmarkBodySchema = z
  .object({
    name: nameSchema.optional(),
    lat: latSchema.optional(),
    lng: lngSchema.optional(),
    zoneId: z.string().min(1).optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'minimal satu field harus diisi',
  });

const listLandmarksQuerySchema = z.object({
  zoneId: z.string().optional(),
  q: z.string().trim().max(SEARCH_MAX_LENGTH).optional().meta({
    description: 'Cari nama patokan (tanpa membedakan huruf besar/kecil)',
  }),
});

export class CreateLandmarkBodyDto extends createZodDto(createLandmarkBodySchema) {}
export class UpdateLandmarkBodyDto extends createZodDto(updateLandmarkBodySchema) {}
export class ListLandmarksQueryDto extends createZodDto(listLandmarksQuerySchema) {}
export class LandmarkResponseDto extends createZodDto(envelope(landmarkItemSchema)) {}
export class LandmarkListResponseDto extends createZodDto(envelope(z.array(landmarkItemSchema))) {}

export type LandmarkItem = z.infer<typeof landmarkItemSchema>;
export type CreateLandmarkBody = z.infer<typeof createLandmarkBodySchema>;
export type UpdateLandmarkBody = z.infer<typeof updateLandmarkBodySchema>;
export type ListLandmarksQuery = z.infer<typeof listLandmarksQuerySchema>;
