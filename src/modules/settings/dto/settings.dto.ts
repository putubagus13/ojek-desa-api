import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { envelope, paginatedEnvelope } from '../../../common/dto/envelope';
import { paginationQuerySchema } from '../../../common/dto/pagination';
import { settingsPatchSchema } from '../settings.registry';

const MIN_REASON_LENGTH = 3;
const MAX_REASON_LENGTH = 500;

const settingItemSchema = z.object({
  key: z.string().meta({ example: 'tariff.minFare' }),
  value: z.unknown().meta({ description: 'Nilai yang berlaku sekarang' }),
  default: z.unknown().meta({ description: 'Nilai bawaan dari sistem' }),
  isDefault: z.boolean().meta({ description: 'true bila belum pernah diubah OWNER' }),
  group: z.enum(['tariff', 'dispatch', 'auth', 'alert', 'driver', 'service', 'report', 'app']),
  description: z.string(),
  unit: z.string().nullable().meta({ example: 'rupiah' }),
  updatedAt: z.iso.datetime().nullable(),
  updatedByName: z.string().nullable(),
});

const updateSettingsBodySchema = z.object({
  values: (settingsPatchSchema as unknown as z.ZodType<Record<string, unknown>>)
    .refine((values) => Object.keys(values).length > 0, {
      message: 'minimal satu pengaturan harus diisi',
    })
    .meta({
      description:
        'Pasangan key → nilai baru, mis. `{ "tariff.minFare": 12000 }`. Key tak dikenal ditolak.',
    }),
  reason: z.string().trim().min(MIN_REASON_LENGTH).max(MAX_REASON_LENGTH).optional().meta({
    description: 'Catatan perubahan (opsional tetapi dianjurkan); tampil di riwayat',
    example: 'Penyesuaian tarif karena kenaikan harga BBM',
  }),
});

const settingChangeSchema = z.object({
  key: z.string(),
  from: z.unknown().meta({ description: 'Nilai sebelumnya' }),
  to: z.unknown().meta({ description: 'Nilai baru' }),
});

const settingHistoryItemSchema = z.object({
  id: z.string(),
  at: z.iso.datetime(),
  by: z.object({ id: z.string(), name: z.string() }).nullable(),
  reason: z.string().nullable(),
  changes: z.array(settingChangeSchema).meta({
    description: 'Kosong bila permintaan tidak mengubah apa pun (nilainya sudah sama)',
  }),
});

export class UpdateSettingsBodyDto extends createZodDto(updateSettingsBodySchema) {}
export class SettingsHistoryQueryDto extends createZodDto(paginationQuerySchema) {}
export class SettingsResponseDto extends createZodDto(envelope(z.array(settingItemSchema))) {}
export class SettingsHistoryResponseDto extends createZodDto(
  paginatedEnvelope(settingHistoryItemSchema),
) {}

export type SettingItem = z.infer<typeof settingItemSchema>;
export type SettingHistoryItem = z.infer<typeof settingHistoryItemSchema>;
export type UpdateSettingsBody = { values: Partial<Record<string, unknown>>; reason?: string };
