import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { envelope, paginatedEnvelope } from '../../../common/dto/envelope';
import { paginationQuerySchema } from '../../../common/dto/pagination';

const MAX_NOTE_LENGTH = 2000;
const MIN_REASON_LENGTH = 3;
const MAX_REASON_LENGTH = 500;

const isoDateTime = z.iso.datetime({ offset: true }).meta({ example: '2026-12-06T10:00:00Z' });

const shiftSummarySchema = z.object({
  durationMinutes: z.number().int(),
  forceEnded: z
    .object({ by: z.string(), reason: z.string() })
    .optional()
    .meta({ description: 'Ada bila shift ditutup paksa oleh OWNER' }),
});

export const shiftItemSchema = z.object({
  id: z.string(),
  userId: z.string(),
  adminName: z.string().meta({ example: 'Budi Santoso' }),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable().meta({ description: 'null selama shift masih berjalan' }),
  lateMinutes: z.number().int().meta({
    description: 'Menit keterlambatan. Selalu 0 sampai jadwal shift (FR-SHF-06) tersedia.',
  }),
  handoverNote: z.string().nullable(),
  handoverReadAt: z.iso.datetime().nullable(),
  summary: shiftSummarySchema.nullable(),
});

const pendingHandoverSchema = z.object({
  shiftId: z.string(),
  adminName: z.string(),
  endedAt: z.iso.datetime(),
  handoverNote: z.string(),
});

const startShiftResultSchema = shiftItemSchema.extend({
  pendingHandover: pendingHandoverSchema.nullable().meta({
    description:
      'Catatan serah terima dari shift sebelumnya yang belum dibaca. Tandai dengan ' +
      '`POST /shifts/{id}/handover/read`.',
  }),
});

const endShiftBodySchema = z.object({
  handoverNote: z
    .string()
    .trim()
    .min(1)
    .max(MAX_NOTE_LENGTH)
    .meta({ example: 'Ada 2 order terjadwal besok pagi. Driver Andi sedang istirahat.' }),
});

const forceEndBodySchema = z.object({
  reason: z.string().trim().min(MIN_REASON_LENGTH).max(MAX_REASON_LENGTH).meta({
    example: 'Admin lupa mengakhiri shift',
  }),
  handoverNote: z.string().trim().min(1).max(MAX_NOTE_LENGTH).optional(),
});

const listShiftsQuerySchema = paginationQuerySchema.extend({
  userId: z.string().optional(),
  status: z.enum(['active', 'ended']).optional(),
  from: isoDateTime.optional().meta({ description: 'Shift yang mulai sejak waktu ini' }),
  to: isoDateTime.optional().meta({ description: 'Shift yang mulai sampai waktu ini' }),
});

export class EndShiftBodyDto extends createZodDto(endShiftBodySchema) {}
export class ForceEndShiftBodyDto extends createZodDto(forceEndBodySchema) {}
export class ListShiftsQueryDto extends createZodDto(listShiftsQuerySchema) {}
export class ShiftResponseDto extends createZodDto(envelope(shiftItemSchema)) {}
export class StartShiftResponseDto extends createZodDto(envelope(startShiftResultSchema)) {}
export class CurrentShiftResponseDto extends createZodDto(envelope(shiftItemSchema.nullable())) {}
export class ShiftListResponseDto extends createZodDto(paginatedEnvelope(shiftItemSchema)) {}

export type ShiftItem = z.infer<typeof shiftItemSchema>;
export type PendingHandover = z.infer<typeof pendingHandoverSchema>;
export type StartShiftResult = z.infer<typeof startShiftResultSchema>;
export type EndShiftBody = z.infer<typeof endShiftBodySchema>;
export type ForceEndShiftBody = z.infer<typeof forceEndBodySchema>;
export type ListShiftsQuery = z.infer<typeof listShiftsQuerySchema>;
