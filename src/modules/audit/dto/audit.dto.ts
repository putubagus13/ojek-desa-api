import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { paginatedEnvelope } from '../../../common/dto/envelope';
import { paginationQuerySchema } from '../../../common/dto/pagination';

const auditLogItemSchema = z.object({
  id: z.string(),
  userId: z
    .string()
    .nullable()
    .meta({ description: 'Pelaku; null untuk aksi sistem atau login gagal' }),
  action: z.string().meta({ example: 'user.create' }),
  entity: z.string().meta({ example: 'User' }),
  entityId: z.string().nullable(),
  reason: z.string().nullable(),
  elevated: z.boolean().meta({ description: 'Dilakukan dengan Kunci Dispatch (dispatch manual)' }),
  data: z.unknown().meta({
    description: 'Ringkasan body (`body`) dan kondisi sebelum (`before`), tanpa data sensitif',
  }),
  ip: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

const isoDateTime = z.iso.datetime({ offset: true }).meta({ example: '2026-12-06T10:00:00Z' });

const listQuerySchema = paginationQuerySchema
  .extend({
    userId: z.string().optional(),
    action: z.string().optional().meta({ example: 'auth.login_failed' }),
    entity: z.string().optional().meta({ example: 'User' }),
    entityId: z.string().optional(),
    // String ISO 8601, bukan z.coerce.date(): tipe Date tidak bisa dipetakan ke JSON Schema,
    // dan itu membuat pembuatan dokumen Swagger (dan start aplikasi) gagal.
    from: isoDateTime.optional().meta({ description: 'Sejak waktu ini (ISO 8601)' }),
    to: isoDateTime.optional().meta({ description: 'Sampai waktu ini (ISO 8601)' }),
  })
  .refine((query) => !query.from || !query.to || Date.parse(query.from) <= Date.parse(query.to), {
    path: ['from'],
    message: 'harus sebelum atau sama dengan "to"',
  });

export class ListAuditLogsQueryDto extends createZodDto(listQuerySchema) {}
export class AuditLogListResponseDto extends createZodDto(paginatedEnvelope(auditLogItemSchema)) {}

export type AuditLogItem = z.infer<typeof auditLogItemSchema>;
export type ListAuditLogsQuery = z.infer<typeof listQuerySchema>;
