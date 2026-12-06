import { BadRequestException } from '@nestjs/common';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { checkSchedule } from './order-schedule.rules';

/** Mengubah teks ISO menjadi waktu jemput terjadwal, atau menolak (FR-ORD-01) dengan `SCHEDULE_INVALID`. */
export function parseSchedule(value: string, now: Date): Date {
  const scheduledAt = new Date(value);
  const problem = checkSchedule(scheduledAt, now);
  if (!problem) return scheduledAt;
  throw new BadRequestException({
    code: ERROR_CODES.SCHEDULE_INVALID,
    message:
      problem === 'PAST'
        ? 'Waktu jemput terjadwal harus di masa depan'
        : 'Waktu jemput terjadwal terlalu jauh (maksimal 30 hari ke depan)',
  });
}
