import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { MAX_DISTANCE_METERS } from '../../../common/constants/validation.constants';
import { envelope } from '../../../common/dto/envelope';

const distanceItemSchema = z.object({
  fromId: z.string(),
  toId: z.string(),
  meters: z.number().int().meta({ description: 'Jarak rute dalam meter', example: 5200 }),
  isManual: z
    .boolean()
    .meta({ description: 'true bila dikoreksi manual; tidak tertimpa hitung ulang' }),
  updatedAt: z.iso.datetime(),
});

const listDistancesQuerySchema = z.object({
  fromId: z.string().optional(),
  toId: z.string().optional(),
});

const correctDistanceBodySchema = z
  .object({
    fromId: z.string().min(1),
    toId: z.string().min(1),
    meters: z.number().int().min(0).max(MAX_DISTANCE_METERS).meta({ example: 4800 }),
    bothDirections: z.boolean().default(true).meta({
      description: 'true (bawaan): koreksi berlaku A→B dan B→A. false: hanya A→B.',
    }),
  })
  .refine((body) => body.fromId !== body.toId, {
    path: ['toId'],
    message: 'tidak boleh sama dengan fromId',
  });

const recomputeResultSchema = z.object({
  computed: z.number().int().meta({ description: 'Jumlah pasangan yang dihitung dan disimpan' }),
  skippedManual: z.number().int().meta({ description: 'Pasangan manual yang dipertahankan' }),
  unreachable: z
    .array(z.object({ fromId: z.string(), toId: z.string() }))
    .meta({ description: 'Pasangan yang tidak terhubung lewat jalan; perlu diisi manual' }),
});

export class ListDistancesQueryDto extends createZodDto(listDistancesQuerySchema) {}
export class CorrectDistanceBodyDto extends createZodDto(correctDistanceBodySchema) {}
export class DistanceListResponseDto extends createZodDto(envelope(z.array(distanceItemSchema))) {}
export class RecomputeResponseDto extends createZodDto(envelope(recomputeResultSchema)) {}

export type DistanceItem = z.infer<typeof distanceItemSchema>;
export type ListDistancesQuery = z.infer<typeof listDistancesQuerySchema>;
export type CorrectDistanceBody = z.infer<typeof correctDistanceBodySchema>;
export type RecomputeResult = z.infer<typeof recomputeResultSchema>;
