import { Role } from '@prisma/client';

export interface PermissionSubject {
  role: Role;
  canManualDispatch: boolean;
}

/**
 * Matriks izin PRD bagian 4: dispatch manual dimiliki OWNER dan ADMIN yang diberi izin.
 * COORDINATOR tidak pernah boleh walau flag-nya menyala (mis. sisa dari perubahan peran).
 * Ini hanya izin dasar; aksinya sendiri tetap butuh Kunci Dispatch (S6).
 */
export function canUseManualDispatch(subject: PermissionSubject): boolean {
  if (subject.role === Role.OWNER) return true;
  return subject.role === Role.ADMIN && subject.canManualDispatch;
}
