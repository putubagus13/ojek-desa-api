import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { Paginated, toPaginated, toSkipTake } from '../../common/dto/pagination';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import {
  EndShiftBody,
  ForceEndShiftBody,
  ListShiftsQuery,
  PendingHandover,
  ShiftItem,
  StartShiftResult,
} from './dto/shifts.dto';
import { ShiftSummary, buildShiftSummary, decideHandoverRead } from './shift.rules';

const WITH_ADMIN = { user: { select: { name: true } } } satisfies Prisma.AdminShiftInclude;
type ShiftRow = Prisma.AdminShiftGetPayload<{ include: typeof WITH_ADMIN }>;

const isoOrNull = (date: Date | null): string | null => (date ? date.toISOString() : null);

function toItem(row: ShiftRow): ShiftItem {
  return {
    id: row.id,
    userId: row.userId,
    adminName: row.user.name,
    startedAt: row.startedAt.toISOString(),
    endedAt: isoOrNull(row.endedAt),
    lateMinutes: row.lateMinutes,
    handoverNote: row.handoverNote,
    handoverReadAt: isoOrNull(row.handoverReadAt),
    summary: row.summary as ShiftSummary | null,
  };
}

function toWhere(query: ListShiftsQuery): Prisma.AdminShiftWhereInput {
  const { userId, status, from, to } = query;
  return {
    userId,
    endedAt: status === undefined ? undefined : status === 'active' ? null : { not: null },
    startedAt:
      from || to
        ? { gte: from ? new Date(from) : undefined, lte: to ? new Date(to) : undefined }
        : undefined,
  };
}

const noActiveShift = (): ConflictException =>
  new ConflictException({
    code: ERROR_CODES.NO_ACTIVE_SHIFT,
    message: 'Anda tidak sedang menjalankan shift',
  });

const shiftNotFound = (): NotFoundException =>
  new NotFoundException({ code: ERROR_CODES.SHIFT_NOT_FOUND, message: 'Shift tidak ditemukan' });

const shiftAlreadyEnded = (): ConflictException =>
  new ConflictException({
    code: ERROR_CODES.SHIFT_ALREADY_ENDED,
    message: 'Shift ini sudah berakhir',
  });

@Injectable()
export class ShiftsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Satu-satunya shift yang sedang berjalan (FR-SHF-02), atau null. */
  async current(): Promise<ShiftItem | null> {
    const row = await this.prisma.adminShift.findFirst({
      where: { endedAt: null },
      include: WITH_ADMIN,
    });
    return row ? toItem(row) : null;
  }

  /** Shift aktif milik `userId` sendiri, atau null. */
  async activeFor(userId: string): Promise<ShiftItem | null> {
    const row = await this.prisma.adminShift.findFirst({
      where: { userId, endedAt: null },
      include: WITH_ADMIN,
    });
    return row ? toItem(row) : null;
  }

  async list(query: ListShiftsQuery): Promise<Paginated<ShiftItem>> {
    const where = toWhere(query);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.adminShift.findMany({
        where,
        include: WITH_ADMIN,
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        ...toSkipTake(query),
      }),
      this.prisma.adminShift.count({ where }),
    ]);
    return toPaginated(rows.map(toItem), total, query);
  }

  /**
   * Mulai shift (FR-SHF-01, FR-SHF-02). Cek di aplikasi memberi pesan yang jelas (siapa yang
   * sedang bertugas); partial unique index di database menjamin hanya satu yang menang bila
   * dua admin menekan "mulai" bersamaan.
   */
  async start(user: AuthenticatedUser): Promise<StartShiftResult> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const active = await tx.adminShift.findFirst({
          where: { endedAt: null },
          include: WITH_ADMIN,
        });
        if (active) throw this.alreadyActive(active);

        const created = await tx.adminShift.create({
          data: { userId: user.id },
          include: WITH_ADMIN,
        });
        return { ...toItem(created), pendingHandover: await this.pendingHandover(tx, user.id) };
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw this.alreadyActive(await this.findActiveRow());
    }
  }

  /** Akhiri shift sendiri (FR-SHF-03); catatan serah terima wajib, ringkasan disimpan otomatis. */
  async end(user: AuthenticatedUser, body: EndShiftBody): Promise<ShiftItem> {
    return this.prisma.$transaction(async (tx) => {
      const shift = await tx.adminShift.findFirst({ where: { userId: user.id, endedAt: null } });
      if (!shift) throw noActiveShift();

      const now = new Date();
      const { count } = await tx.adminShift.updateMany({
        where: { id: shift.id, endedAt: null },
        data: {
          endedAt: now,
          handoverNote: body.handoverNote,
          summary: buildShiftSummary(shift.startedAt, now),
        },
      });
      if (count === 0) throw noActiveShift();
      return this.reload(tx, shift.id);
    });
  }

  /**
   * Tandai catatan serah terima sudah dibaca (FR-SHF-04). Idempoten: menandai ulang catatan
   * yang sudah dibaca mengembalikan hasil yang sama tanpa mengubah waktu bacanya.
   */
  async markHandoverRead(reader: AuthenticatedUser, id: string): Promise<ShiftItem> {
    const shift = await this.prisma.adminShift.findUnique({ where: { id }, include: WITH_ADMIN });
    if (!shift) throw shiftNotFound();

    const decision = decideHandoverRead(shift, reader.id);
    if (decision === 'OK') {
      await this.prisma.adminShift.updateMany({
        where: { id, handoverReadAt: null },
        data: { handoverReadAt: new Date() },
      });
    } else if (decision !== 'ALREADY_READ') {
      throw new ConflictException({
        code: ERROR_CODES.HANDOVER_NOT_AVAILABLE,
        message: 'Catatan serah terima ini tidak bisa ditandai dibaca',
      });
    }
    return this.reload(this.prisma, id);
  }

  /** OWNER menutup paksa shift yang tertinggal (FR-SHF-05); alasan wajib dan tercatat. */
  async forceEnd(
    owner: AuthenticatedUser,
    id: string,
    body: ForceEndShiftBody,
  ): Promise<ShiftItem> {
    return this.prisma.$transaction(async (tx) => {
      const shift = await tx.adminShift.findUnique({ where: { id } });
      if (!shift) throw shiftNotFound();
      if (shift.endedAt) throw shiftAlreadyEnded();

      const now = new Date();
      const summary = buildShiftSummary(shift.startedAt, now, {
        by: owner.id,
        reason: body.reason,
      });
      const { count } = await tx.adminShift.updateMany({
        where: { id, endedAt: null },
        data: {
          endedAt: now,
          handoverNote: body.handoverNote ?? null,
          summary,
        },
      });
      if (count === 0) throw shiftAlreadyEnded();
      return this.reload(tx, id);
    });
  }

  /** Catatan serah terima terbaru dari admin lain yang belum dibaca. */
  private async pendingHandover(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<PendingHandover | null> {
    const row = await tx.adminShift.findFirst({
      where: {
        userId: { not: userId },
        endedAt: { not: null },
        handoverNote: { not: null },
        handoverReadAt: null,
      },
      orderBy: { endedAt: 'desc' },
      include: WITH_ADMIN,
    });
    if (!row?.endedAt || !row.handoverNote) return null;
    return {
      shiftId: row.id,
      adminName: row.user.name,
      endedAt: row.endedAt.toISOString(),
      handoverNote: row.handoverNote,
    };
  }

  private async reload(
    db: Prisma.TransactionClient | PrismaService,
    id: string,
  ): Promise<ShiftItem> {
    return toItem(await db.adminShift.findUniqueOrThrow({ where: { id }, include: WITH_ADMIN }));
  }

  private findActiveRow(): Promise<ShiftRow | null> {
    return this.prisma.adminShift.findFirst({ where: { endedAt: null }, include: WITH_ADMIN });
  }

  private alreadyActive(active: ShiftRow | null): ConflictException {
    return new ConflictException({
      code: ERROR_CODES.SHIFT_ALREADY_ACTIVE,
      message: active
        ? `Shift sedang dipegang ${active.user.name}. Tunggu sampai shift tersebut berakhir.`
        : 'Sudah ada shift yang sedang berjalan',
      details: active ? { shiftId: active.id, adminName: active.user.name } : undefined,
    });
  }
}
