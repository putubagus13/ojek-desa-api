import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { envelope } from '../../../common/dto/envelope';
import { DISPATCH_MODES } from '../dispatch-mode.rules';

const modeSchema = z.enum(DISPATCH_MODES);

const setModeBodySchema = z.strictObject({
  mode: modeSchema.meta({
    description: '`AUTO` (bot memilih) atau `MANUAL` (admin memilih, butuh Kunci Dispatch)',
  }),
  reason: z.string().trim().min(3, { message: 'alasan wajib diisi (minimal 3 karakter)' }).max(200),
});

const modeStateSchema = z.object({
  mode: modeSchema,
  changedAt: z.iso
    .datetime()
    .nullable()
    .meta({ description: 'Kapan terakhir diubah; null bila masih bawaan' }),
  changedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  bot: z.object({
    health: z.enum(['healthy', 'degraded', 'disabled']),
    lastError: z.string().nullable().meta({
      description: 'Alasan bot dianggap bermasalah (tiga kegagalan beruntun); selain itu null',
    }),
  }),
});

export class SetDispatchModeBodyDto extends createZodDto(setModeBodySchema) {}
export class DispatchModeResponseDto extends createZodDto(envelope(modeStateSchema)) {}
export type SetDispatchModeBody = z.infer<typeof setModeBodySchema>;
export type DispatchModeState = z.infer<typeof modeStateSchema>;
