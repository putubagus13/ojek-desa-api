import { ServiceType } from '@prisma/client';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { MAX_DISTANCE_METERS } from '../../../common/constants/validation.constants';
import { envelope } from '../../../common/dto/envelope';

const quoteBodySchema = z
  .object({
    service: z.enum(ServiceType).meta({ example: 'OJEK' }),
    pickupLandmarkId: z.string().min(1).optional().meta({ description: 'Patokan jemput' }),
    dropLandmarkId: z.string().min(1).optional().meta({ description: 'Patokan tujuan' }),
    distanceMeters: z.number().int().min(0).max(MAX_DISTANCE_METERS).optional().meta({
      description: 'Jarak manual dalam meter, untuk titik bebas yang bukan patokan',
      example: 5200,
    }),
  })
  .refine(
    (body) => {
      const usesLandmarks =
        body.pickupLandmarkId !== undefined || body.dropLandmarkId !== undefined;
      const landmarksComplete =
        body.pickupLandmarkId !== undefined && body.dropLandmarkId !== undefined;
      const usesManual = body.distanceMeters !== undefined;
      return usesLandmarks !== usesManual && (!usesLandmarks || landmarksComplete);
    },
    {
      path: ['distanceMeters'],
      message:
        'isi pasangan pickupLandmarkId + dropLandmarkId, atau distanceMeters saja (tidak keduanya)',
    },
  );

const routePointSchema = z.object({ id: z.string(), name: z.string() });

const quoteResultSchema = z.object({
  service: z.enum(ServiceType),
  distanceMeters: z.number().int(),
  distanceSource: z.enum(['LANDMARKS', 'MANUAL']).meta({
    description: 'LANDMARKS: jarak dari tabel jarak antar patokan. MANUAL: jarak yang diketik.',
  }),
  route: z
    .object({ pickup: routePointSchema, drop: routePointSchema })
    .nullable()
    .meta({ description: 'Patokan jemput dan tujuan; null untuk jarak manual' }),
  fare: z
    .number()
    .int()
    .meta({ description: 'Tarif akhir (rupiah), sudah dibulatkan', example: 17_500 }),
  isOutOfZone: z.boolean().meta({ description: 'Jarak melewati batas zona' }),
  breakdown: z.object({
    billableKm: z
      .number()
      .int()
      .meta({ description: 'Km yang ditagih: jarak dibulatkan ke atas ke km penuh (minimal 1)' }),
    source: z.enum(['TABLE', 'BEYOND_TABLE']).meta({
      description:
        'TABLE: harga km itu dari tabel. BEYOND_TABLE: di luar ujung tabel (ditambah tarif per km tambahan).',
    }),
    rawFare: z.number().int().meta({ description: 'Tarif sebelum pembulatan' }),
    roundingStep: z.number().int(),
  }),
  talangan: z
    .object({ fee: z.number().int(), limit: z.number().int() })
    .nullable()
    .meta({
      description:
        'Hanya untuk layanan yang bisa ditalangi (TITIP, MAKAN): fee talangan dan batas perkiraan belanja. ' +
        'Tidak termasuk dalam `fare`.',
    }),
});

export class QuoteBodyDto extends createZodDto(quoteBodySchema) {}
export class QuoteResponseDto extends createZodDto(envelope(quoteResultSchema)) {}

export type QuoteBody = z.infer<typeof quoteBodySchema>;
export type QuoteResult = z.infer<typeof quoteResultSchema>;
