import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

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
}
