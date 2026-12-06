import { Injectable } from '@nestjs/common';
import { AuditLog, Prisma } from '@prisma/client';
import { Paginated, toPaginated, toSkipTake } from '../../common/dto/pagination';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditLogItem, ListAuditLogsQuery } from './dto/audit.dto';

function toItem(row: AuditLog): AuditLogItem {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

function toWhere(query: ListAuditLogsQuery): Prisma.AuditLogWhereInput {
  const { userId, action, entity, entityId, from, to } = query;
  return {
    userId,
    action,
    entity,
    entityId,
    createdAt:
      from || to
        ? { gte: from ? new Date(from) : undefined, lte: to ? new Date(to) : undefined }
        : undefined,
  };
}

export interface AuditEntry {
  userId?: string | null;
  /** Nama aksi `domain.aksi`, mis. `user.create`. */
  action: string;
  entity: string;
  entityId?: string | null;
  reason?: string | null;
  elevated?: boolean;
  /** Data ringkas yang sudah disensor (lihat `redactSensitive`). */
  data?: unknown;
  ip?: string | null;
}

/**
 * Satu-satunya jalan menulis audit log. Tidak ada metode ubah atau hapus, dan tidak ada
 * endpoint tulis: audit log bersifat append-only (NFR-06).
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Menulis satu baris audit. Berikan `tx` agar tercatat atomik bersama perubahan datanya
   * di dalam `prisma.$transaction`.
   */
  async record(entry: AuditEntry, tx: Prisma.TransactionClient = this.prisma): Promise<void> {
    await tx.auditLog.create({
      data: {
        userId: entry.userId ?? null,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        reason: entry.reason ?? null,
        elevated: entry.elevated ?? false,
        data: entry.data === undefined ? undefined : (entry.data as Prisma.InputJsonValue),
        ip: entry.ip ?? null,
      },
    });
  }

  /** Daftar audit log terbaru lebih dulu, dengan filter opsional dan paginasi. */
  async list(query: ListAuditLogsQuery): Promise<Paginated<AuditLogItem>> {
    const where = toWhere(query);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...toSkipTake(query),
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return toPaginated(rows.map(toItem), total, query);
  }
}
