import { ServiceType } from '@prisma/client';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { MAX_DISTANCE_METERS } from '../../../common/constants/validation.constants';
import { envelope } from '../../../common/dto/envelope';

const quoteBodySchema = z.object({
  service: z.enum(ServiceType).meta({ example: 'OJEK' }),
  distanceMeters: z
    .number()
    .int()
    .min(0)
    .max(MAX_DISTANCE_METERS)
    .meta({ description: 'Jarak rute dalam meter', example: 5200 }),
});

const quoteResultSchema = z.object({
  service: z.enum(ServiceType),
  distanceMeters: z.number().int(),
  fare: z
    .number()
    .int()
    .meta({ description: 'Tarif akhir (rupiah), sudah dibulatkan', example: 17_500 }),
  isOutOfZone: z.boolean().meta({ description: 'Jarak melewati batas zona' }),
  breakdown: z.object({
    band: z.enum(['MINIMUM', 'STANDARD', 'OUT_OF_ZONE']),
    billableKm: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Km yang ditagih di atas jarak dasar (hanya pita STANDARD)' }),
    rawFare: z.number().int().meta({ description: 'Tarif sebelum pembulatan' }),
    roundingStep: z.number().int(),
    minFare: z.number().int(),
    perKmFare: z.number().int(),
    outOfZoneFactorPercent: z.number().int(),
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
