export const MAX_SCHEDULE_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type ScheduleProblem = 'PAST' | 'TOO_FAR';

/** Waktu jemput terjadwal harus di masa depan dan paling jauh `MAX_SCHEDULE_DAYS` hari lagi. */
export function checkSchedule(scheduledAt: Date, now: Date): ScheduleProblem | null {
  const time = scheduledAt.getTime();
  if (Number.isNaN(time) || time <= now.getTime()) return 'PAST';
  return time - now.getTime() > MAX_SCHEDULE_DAYS * MS_PER_DAY ? 'TOO_FAR' : null;
}

/**
 * Apakah dispatch otomatis order terjadwal sudah waktunya dibuka (FR-ORD-10): `leadMin` menit
 * sebelum waktu jemput. Order yang waktunya sudah lewat tetap dianggap waktunya, supaya order yang
 * terlewat (mis. API mati sebentar) tidak menggantung selamanya.
 */
export function isScheduledDispatchDue(scheduledAt: Date, now: Date, leadMin: number): boolean {
  return now.getTime() >= scheduledAt.getTime() - leadMin * 60_000;
}
