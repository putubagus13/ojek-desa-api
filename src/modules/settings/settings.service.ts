import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { AppSetting, Prisma } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { Paginated, PaginationQuery, toPaginated, toSkipTake } from '../../common/dto/pagination';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditContext } from '../audit/audit-context';
import { TariffConfig } from '../tariff/tariff.calculator';
import { SettingHistoryItem, SettingItem, UpdateSettingsBody } from './dto/settings.dto';
import { SETTINGS, SETTING_KEYS, SettingValues } from './settings.registry';
import { extractChanges, findSettingsProblems, resolveValuesReport } from './settings.rules';

export const SETTINGS_AUDIT_ACTION = 'settings.update';
export const SETTINGS_AUDIT_ENTITY = 'Setting';

type Db = Prisma.TransactionClient | PrismaService;

@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditContext: AuditContext,
  ) {}

  /** Semua pengaturan dengan nilai efektif (nilai tersimpan, atau bawaan bila belum diubah). */
  async getValues(db: Db = this.prisma): Promise<SettingValues> {
    return this.resolve(await db.appSetting.findMany());
  }

  /**
   * Konfigurasi tarif dan talangan dari pengaturan terkini, dibaca dalam satu query supaya
   * satu quote selalu memakai nilai yang konsisten.
   */
  async getTariffSnapshot(): Promise<{
    config: TariffConfig;
    talangan: { fee: number; limit: number };
  }> {
    const values = await this.getValues();
    return {
      config: {
        minFare: values['tariff.minFare'],
        baseMeters: values['tariff.baseMeters'],
        perKmFare: values['tariff.perKmFare'],
        zoneLimitMeters: values['tariff.zoneLimitMeters'],
        outOfZoneFactorPercent: values['tariff.outOfZoneFactorPercent'],
        roundingStep: values['tariff.roundingStep'],
      },
      talangan: { fee: values['tariff.talanganFee'], limit: values['tariff.talanganLimit'] },
    };
  }

  async list(db: Db = this.prisma): Promise<SettingItem[]> {
    const rows = await db.appSetting.findMany();
    const names = await this.userNames(
      db,
      rows.map((row) => row.updatedBy),
    );
    const values = this.resolve(rows);
    const byKey = new Map(rows.map((row) => [row.key, row]));

    return SETTING_KEYS.map((key) => {
      const row = byKey.get(key);
      const definition = SETTINGS[key];
      return {
        key,
        value: values[key],
        default: definition.default,
        isDefault: row === undefined,
        group: definition.group,
        description: definition.description,
        unit: definition.unit ?? null,
        updatedAt: row ? row.updatedAt.toISOString() : null,
        updatedByName: row?.updatedBy ? (names.get(row.updatedBy) ?? null) : null,
      };
    });
  }

  /**
   * Mengubah sebagian pengaturan (FR-TRF-01, FR-SET-01). Nilai dicek terhadap pengaturan lain
   * yang tidak ikut dikirim. Hanya key yang benar-benar berubah yang ditulis, dan nilai lamanya
   * dititipkan ke audit log (`before`) sehingga riwayat perubahan bisa dibaca kembali.
   */
  async update(actor: AuthenticatedUser, input: UpdateSettingsBody): Promise<SettingItem[]> {
    return this.prisma.$transaction(async (tx) => {
      const current = await this.getValues(tx);
      const sent = input.values as Partial<SettingValues>;
      const changedKeys = SETTING_KEYS.filter((key) => key in sent && sent[key] !== current[key]);
      if (changedKeys.length === 0) return this.list(tx);

      this.assertConsistent({ ...current, ...sent });
      this.auditContext.setBefore(
        Object.fromEntries(changedKeys.map((key) => [key, current[key]])),
      );
      for (const key of changedKeys) {
        const value = sent[key] as Prisma.InputJsonValue;
        await tx.appSetting.upsert({
          where: { key },
          create: { key, value, updatedBy: actor.id },
          update: { value, updatedBy: actor.id },
        });
      }
      return this.list(tx);
    });
  }

  /** Riwayat perubahan pengaturan (catatan perubahan), terbaru lebih dulu, diturunkan dari audit log. */
  async history(query: PaginationQuery): Promise<Paginated<SettingHistoryItem>> {
    const where = { action: SETTINGS_AUDIT_ACTION, entity: SETTINGS_AUDIT_ENTITY };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...toSkipTake(query),
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    const names = await this.userNames(
      this.prisma,
      rows.map((row) => row.userId),
    );

    const items = rows.map((row) => ({
      id: row.id,
      at: row.createdAt.toISOString(),
      by: row.userId ? { id: row.userId, name: names.get(row.userId) ?? 'Pengguna dihapus' } : null,
      reason: row.reason,
      changes: extractChanges(row.data),
    }));
    return toPaginated(items, total, query);
  }

  private resolve(rows: AppSetting[]): SettingValues {
    const { values, invalidKeys } = resolveValuesReport(rows);
    if (invalidKeys.length > 0) {
      this.logger.warn(`Nilai pengaturan rusak, memakai bawaan: ${invalidKeys.join(', ')}`);
    }
    return values;
  }

  private assertConsistent(values: SettingValues): void {
    const problems = findSettingsProblems(values);
    if (problems.length === 0) return;
    throw new BadRequestException({
      code: ERROR_CODES.SETTINGS_INCONSISTENT,
      message: 'Kombinasi pengaturan tidak valid',
      details: problems,
    });
  }

  private async userNames(db: Db, ids: (string | null)[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((id): id is string => id !== null))];
    if (unique.length === 0) return new Map();
    const users = await db.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, name: true },
    });
    return new Map(users.map((user) => [user.id, user.name]));
  }
}
