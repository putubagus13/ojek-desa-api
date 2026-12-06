import { Role } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes';

/** Peran yang boleh diberikan lewat API. OWNER hanya dibuat oleh seed, tidak bisa lewat API. */
export type AssignableRole = typeof Role.ADMIN | typeof Role.COORDINATOR;

export interface UserPatch {
  name?: string;
  role?: AssignableRole;
  isActive?: boolean;
  canManualDispatch?: boolean;
}

export type UpdateViolation =
  typeof ERROR_CODES.CANNOT_DEACTIVATE_SELF | typeof ERROR_CODES.OWNER_ACCOUNT_PROTECTED;

interface UpdateContext {
  actorId: string;
  target: { id: string; role: Role };
  patch: UserPatch;
}

/**
 * Menjaga agar OWNER tidak bisa mengunci dirinya (atau OWNER lain) keluar dari sistem.
 * Akun OWNER hanya boleh diubah namanya lewat API; peran dan status aktifnya tetap.
 * Mengembalikan kode error pelanggaran, atau null bila perubahan boleh dilakukan.
 */
export function findUpdateViolation({
  actorId,
  target,
  patch,
}: UpdateContext): UpdateViolation | null {
  if (target.role !== Role.OWNER) return null;
  if (target.id === actorId && patch.isActive === false) return ERROR_CODES.CANNOT_DEACTIVATE_SELF;

  const touchesProtected =
    patch.role !== undefined ||
    patch.isActive !== undefined ||
    patch.canManualDispatch !== undefined;
  return touchesProtected ? ERROR_CODES.OWNER_ACCOUNT_PROTECTED : null;
}

/**
 * Izin dispatch manual hanya bermakna untuk ADMIN (PRD bagian 4). Bila peran akhir bukan
 * ADMIN, izin dipaksa mati supaya data tidak menyimpan izin yang tidak berlaku, dan izin
 * tidak "ikut hidup lagi" secara diam-diam bila peran dikembalikan ke ADMIN.
 */
export function normalizePatch(currentRole: Role, patch: UserPatch): UserPatch {
  const finalRole = patch.role ?? currentRole;
  const touchesPermission = patch.canManualDispatch !== undefined || patch.role !== undefined;
  if (finalRole === Role.ADMIN || !touchesPermission) return { ...patch };
  return { ...patch, canManualDispatch: false };
}
