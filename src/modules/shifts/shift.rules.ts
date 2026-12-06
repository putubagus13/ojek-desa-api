import { Role } from '@prisma/client';

const MS_PER_MINUTE = 60 * 1000;

// `type`, bukan `interface`: hanya type alias yang cocok dengan tipe JSON Prisma (index signature).
export type ShiftSummary = {
  durationMinutes: number;
  /** Ada bila OWNER menutup paksa shift yang tertinggal (FR-SHF-05). */
  forceEnded?: { by: string; reason: string };
};

/**
 * Ringkasan yang disimpan otomatis saat shift berakhir (FR-SHF-03). Saat ini hanya durasi;
 * jumlah order menyusul di S3 setelah tabel Order ada.
 */
export function buildShiftSummary(
  startedAt: Date,
  endedAt: Date,
  forceEnded?: { by: string; reason: string },
): ShiftSummary {
  const durationMinutes = Math.max(
    0,
    Math.round((endedAt.getTime() - startedAt.getTime()) / MS_PER_MINUTE),
  );
  return forceEnded ? { durationMinutes, forceEnded } : { durationMinutes };
}

export type HandoverReadDecision = 'OK' | 'ALREADY_READ' | 'NOT_ENDED' | 'NO_NOTE' | 'OWN_SHIFT';

interface HandoverSubject {
  userId: string;
  endedAt: Date | null;
  handoverNote: string | null;
  handoverReadAt: Date | null;
}

/**
 * Apakah `readerId` boleh menandai catatan serah terima sebuah shift sebagai sudah dibaca
 * (FR-SHF-04). Hanya admin lain yang menerima estafet yang boleh; menandai ulang aman.
 */
export function decideHandoverRead(shift: HandoverSubject, readerId: string): HandoverReadDecision {
  if (shift.userId === readerId) return 'OWN_SHIFT';
  if (!shift.endedAt) return 'NOT_ENDED';
  if (!shift.handoverNote) return 'NO_NOTE';
  return shift.handoverReadAt ? 'ALREADY_READ' : 'OK';
}

/**
 * Aksi yang ditandai `@RequireActiveShift()` hanya untuk ADMIN yang sedang bertugas.
 * OWNER tidak terikat shift; COORDINATOR tidak punya shift sehingga tidak pernah lolos.
 */
export function isShiftRequirementMet(role: Role, hasActiveShift: boolean): boolean {
  if (role === Role.OWNER) return true;
  return role === Role.ADMIN && hasActiveShift;
}
