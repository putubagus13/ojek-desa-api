import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { Paginated, toPaginated, toSkipTake } from '../../common/dto/pagination';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditContext } from '../audit/audit-context';
import { PasswordService } from '../auth/password.service';
import { CreateUserBody, ListUsersQuery, UpdateUserBody, UserItem } from './dto/users.dto';
import { findUpdateViolation, normalizePatch } from './users.rules';

/** Kolom yang boleh keluar. Hash password dan data Kunci Dispatch tidak pernah dipilih. */
const USER_SELECT = {
  id: true,
  username: true,
  name: true,
  role: true,
  canManualDispatch: true,
  isActive: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof USER_SELECT }>;

const toItem = (row: UserRow): UserItem => ({ ...row, createdAt: row.createdAt.toISOString() });

const userNotFound = (): NotFoundException =>
  new NotFoundException({ code: ERROR_CODES.USER_NOT_FOUND, message: 'User tidak ditemukan' });

const usernameTaken = (): ConflictException =>
  new ConflictException({
    code: ERROR_CODES.USERNAME_TAKEN,
    message: 'Username sudah dipakai',
  });

function toWhere(query: ListUsersQuery): Prisma.UserWhereInput {
  const { role, isActive, q } = query;
  return {
    role,
    isActive: isActive === undefined ? undefined : isActive === 'true',
    ...(q
      ? {
          OR: [
            { username: { contains: q, mode: 'insensitive' } },
            { name: { contains: q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly auditContext: AuditContext,
  ) {}

  async list(query: ListUsersQuery): Promise<Paginated<UserItem>> {
    const where = toWhere(query);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: USER_SELECT,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        ...toSkipTake(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    return toPaginated(rows.map(toItem), total, query);
  }

  /** Membuat akun (FR-AUTH-05). Username unik dijaga constraint database, bukan hanya cek di sini. */
  async create(input: CreateUserBody): Promise<UserItem> {
    const { password, canManualDispatch, ...rest } = input;
    const passwordHash = await this.passwords.hash(password);
    try {
      const created = await this.prisma.user.create({
        data: {
          ...rest,
          passwordHash,
          canManualDispatch: normalizePatch(rest.role, { canManualDispatch }).canManualDispatch,
        },
        select: USER_SELECT,
      });
      return toItem(created);
    } catch (error) {
      if (isUniqueViolation(error)) throw usernameTaken();
      throw error;
    }
  }

  /**
   * Mengubah akun. Menonaktifkan akun langsung mengakhiri semua sesinya (refresh token
   * dicabut; access token ditolak karena strategi JWT membaca status user di tiap request).
   */
  async update(actor: AuthenticatedUser, id: string, patch: UpdateUserBody): Promise<UserItem> {
    return this.prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({ where: { id }, select: USER_SELECT });
      if (!target) throw userNotFound();

      const violation = findUpdateViolation({ actorId: actor.id, target, patch });
      if (violation) throw this.violationError(violation);

      const deactivating = patch.isActive === false && target.isActive;
      const changingRole = patch.role !== undefined && patch.role !== target.role;
      // Mengubah peran saat bertugas membuat user tidak bisa lagi menutup shift-nya (hanya ADMIN bisa).
      if (deactivating || changingRole) await this.assertNoActiveShift(tx, id);

      // Snapshot "sebelum" dititipkan ke audit log (sudah tanpa data sensitif karena dari USER_SELECT).
      this.auditContext.setBefore(toItem(target));
      const updated = await tx.user.update({
        where: { id },
        data: normalizePatch(target.role, patch),
        select: USER_SELECT,
      });
      if (deactivating) await this.revokeSessions(tx, id);
      return toItem(updated);
    });
  }

  /** Reset password oleh OWNER (FR-AUTH-05). Semua sesi user itu diakhiri. */
  async resetPassword(id: string, newPassword: string): Promise<void> {
    const passwordHash = await this.passwords.hash(newPassword);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({ where: { id }, data: { passwordHash } });
      if (count === 0) throw userNotFound();
      await this.revokeSessions(tx, id);
    });
  }

  private violationError(code: string): ConflictException {
    const messages: Record<string, string> = {
      [ERROR_CODES.CANNOT_DEACTIVATE_SELF]: 'Anda tidak bisa menonaktifkan akun sendiri',
      [ERROR_CODES.OWNER_ACCOUNT_PROTECTED]:
        'Peran dan status akun OWNER tidak bisa diubah lewat aplikasi',
    };
    return new ConflictException({ code, message: messages[code] ?? 'Perubahan tidak diizinkan' });
  }

  private async assertNoActiveShift(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    const active = await tx.adminShift.findFirst({ where: { userId, endedAt: null } });
    if (!active) return;
    throw new ConflictException({
      code: ERROR_CODES.USER_HAS_ACTIVE_SHIFT,
      message: 'User masih punya shift aktif. Tutup paksa shift-nya terlebih dulu.',
    });
  }

  private async revokeSessions(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    await tx.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
