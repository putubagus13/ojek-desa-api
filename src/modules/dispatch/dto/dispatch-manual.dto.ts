import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { envelope } from '../../../common/dto/envelope';

const MIN_REASON_LENGTH = 3;
const MAX_REASON_LENGTH = 200;

const reasonSchema = z
  .string()
  .trim()
  .min(MIN_REASON_LENGTH, { message: `alasan wajib diisi (minimal ${MIN_REASON_LENGTH} karakter)` })
  .max(MAX_REASON_LENGTH)
  .meta({
    description: 'Alasan aksi manual. Tercatat di riwayat order dan audit log.',
    example: 'HP driver mati, dihubungi lewat telepon',
  });

const manualDriverBodySchema = z.strictObject({
  driverId: z.string().min(1).meta({ description: 'Driver yang dipilih admin' }),
  reason: reasonSchema,
});

/** Langkah maju atas nama driver; pembatalan memakai endpoint `cancel`. */
export const MANUAL_STATUSES = ['HEADING_PICKUP', 'ON_TRIP', 'COMPLETED'] as const;

const manualStatusBodySchema = z.strictObject({
  status: z
    .enum(MANUAL_STATUSES)
    .meta({ description: 'Status tujuan (langkah maju): OTW, JEMPUT, atau SELESAI' }),
  reason: reasonSchema,
});

const candidateSchema = z.object({
  rank: z.number().int(),
  driverId: z.string(),
  name: z.string(),
  plate: z.string(),
  zone: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  zoneDistance: z.number().int().meta({ description: '0 = zona sama, 1 = tetangga, 2 = lainnya' }),
  ordersToday: z.number().int(),
  waitingMinutes: z.number().int(),
  headingToZone: z.boolean(),
});

const candidateListSchema = z.object({
  orderId: z.string(),
  isOutOfZone: z.boolean(),
  readyCount: z.number().int().meta({ description: 'Jumlah driver READY yang sah sekarang' }),
  autoEligible: z.boolean().meta({
    description:
      'Apakah dispatch otomatis akan melayani order ini (aturan luar zona). Penetapan manual tidak terikat aturan ini.',
  }),
  candidates: z.array(candidateSchema),
});

export class ManualDriverBodyDto extends createZodDto(manualDriverBodySchema) {}
export class ManualStatusBodyDto extends createZodDto(manualStatusBodySchema) {}
export class CandidateListResponseDto extends createZodDto(envelope(candidateListSchema)) {}

export type ManualDriverBody = z.infer<typeof manualDriverBodySchema>;
export type ManualStatusBody = z.infer<typeof manualStatusBodySchema>;
export type CandidateList = z.infer<typeof candidateListSchema>;
