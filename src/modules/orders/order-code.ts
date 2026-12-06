const MIN_DIGITS = 3;

/**
 * Kunci tanggal `YYMMDD` menurut zona waktu aplikasi (`app.timezone`), dipakai untuk nomor harian
 * yang mulai dari 001 setiap hari setempat (FR-ORD-02). Memakai tanggal setempat, bukan UTC:
 * order pukul 00:30 WIB sudah termasuk hari berikutnya.
 * @throws RangeError bila zona waktu tidak dikenal.
 */
export function localDateKey(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: '2-digit',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}${part('month')}${part('day')}`;
}

const pad = (n: number): string => String(n).padStart(MIN_DIGITS, '0');

/** Kode unik global, mis. `261206-027`. */
export function formatOrderCode(dateKey: string, dailyNumber: number): string {
  return `${dateKey}-${pad(dailyNumber)}`;
}

/** Nomor yang dilihat admin dan driver, mis. `#027`. */
export function formatDailyNumber(dailyNumber: number): string {
  return `#${pad(dailyNumber)}`;
}
