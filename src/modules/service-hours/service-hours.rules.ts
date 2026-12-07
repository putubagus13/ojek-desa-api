/** Pengingat dikirim sekian menit sebelum jam tutup (FR-DRV-08). */
export const CLOSE_REMINDER_MINUTES = 15;

const MINUTES_PER_HOUR = 60;

export interface ServiceHours {
  /** Jam buka `HH:mm` menurut zona waktu aplikasi. */
  openAt: string;
  /** Jam tutup `HH:mm`, selalu lebih akhir dari `openAt` pada hari yang sama. */
  closeAt: string;
  /** Nama zona waktu IANA (`app.timezone`). */
  timeZone: string;
}

export interface CloseJobsDue {
  reminder: boolean;
  close: boolean;
}

/** `HH:mm` → menit sejak tengah malam. */
export function clockToMinutes(clock: string): number {
  const [hours = '0', minutes = '0'] = clock.split(':');
  return Number(hours) * MINUTES_PER_HOUR + Number(minutes);
}

/**
 * Menit sejak tengah malam menurut zona waktu setempat. Memakai jam setempat, bukan UTC, karena jam
 * layanan ditulis admin dalam waktu desa (NFR-10).
 * @throws RangeError bila zona waktu tidak dikenal.
 */
export function localMinutesOfDay(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return part('hour') * MINUTES_PER_HOUR + part('minute');
}

/** Layanan buka dari `openAt` (termasuk) sampai `closeAt` (tidak termasuk). */
export function isServiceOpen(now: Date, hours: ServiceHours): boolean {
  const minutes = localMinutesOfDay(now, hours.timeZone);
  return minutes >= clockToMinutes(hours.openAt) && minutes < clockToMinutes(hours.closeAt);
}

/**
 * Job jam tutup yang sudah waktunya hari ini. Pengingat berlaku di jendela 15 menit sebelum tutup;
 * penutupan berlaku sejak jam tutup sampai tengah malam. Hasilnya hanya "sudah waktunya": yang
 * menjamin sekali sehari adalah klaim `JobRun`, supaya restart tengah hari tidak mengulang.
 */
export function dueCloseJobs(now: Date, hours: ServiceHours): CloseJobsDue {
  const minutes = localMinutesOfDay(now, hours.timeZone);
  const close = clockToMinutes(hours.closeAt);
  return {
    reminder: minutes >= close - CLOSE_REMINDER_MINUTES && minutes < close,
    close: minutes >= close,
  };
}
