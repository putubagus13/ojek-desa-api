import { DriverWorkStatus } from '@prisma/client';

const MS_PER_MINUTE = 60_000;

export interface IdleState {
  workStatus: DriverWorkStatus;
  lastActivityAt: Date | null;
  readySince: Date | null;
  /** Kapan pertanyaan "masih standby?" dikirim; `null` bila tidak sedang menunggu jawaban. */
  idleAskedAt: Date | null;
}

export interface IdleThresholds {
  checkMin: number;
  answerMin: number;
}

/** `ASK`: kirim pertanyaan. `MARK_UNRESPONSIVE`: tidak dijawab sampai batas. `NONE`: tidak ada tindakan. */
export type IdleAction = 'NONE' | 'ASK' | 'MARK_UNRESPONSIVE';

const minutesSince = (from: Date, now: Date): number =>
  (now.getTime() - from.getTime()) / MS_PER_MINUTE;

/**
 * Keputusan job "masih standby?" (FR-DRV-07). Hanya driver `READY` yang ditanya: `BREAK` adalah
 * istirahat yang disengaja, `BUSY` sedang mengantar, dan `OFF`/`UNRESPONSIVE` sudah tidak menunggu order.
 * Titik acuan "tanpa aktivitas" adalah aktivitas terakhir, atau waktu siap bila belum pernah ada.
 */
export function idleAction(driver: IdleState, now: Date, thresholds: IdleThresholds): IdleAction {
  if (driver.workStatus !== 'READY') return 'NONE';
  const asked = pendingQuestion(driver);
  if (asked) {
    return minutesSince(asked, now) >= thresholds.answerMin ? 'MARK_UNRESPONSIVE' : 'NONE';
  }
  const reference = driver.lastActivityAt ?? driver.readySince;
  if (!reference) return 'NONE';
  return minutesSince(reference, now) >= thresholds.checkMin ? 'ASK' : 'NONE';
}

/**
 * Waktu pertanyaan yang masih menunggu jawaban. Aktivitas apa pun setelah ditanya (menekan tombol,
 * membuka menu, dapat order) dianggap jawaban, jadi penanda lama yang tertinggal tidak membuat
 * driver langsung ditandai tidak merespons.
 */
export function pendingQuestion(driver: IdleState): Date | null {
  const { idleAskedAt, lastActivityAt } = driver;
  if (!idleAskedAt) return null;
  return lastActivityAt && lastActivityAt > idleAskedAt ? null : idleAskedAt;
}
