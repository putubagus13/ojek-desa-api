/** Rentang laporan paling lebar (hari, termasuk kedua ujung); mencegah kueri yang memindai terlalu banyak. */
export const MAX_REPORT_DAYS = 93;

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `YYYY-MM-DD` yang benar-benar ada di kalender (bukan 2026-02-30). */
export function isRealDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

const toUtcMs = (date: string): number => Date.parse(`${date}T00:00:00Z`);

export function addDays(date: string, days: number): string {
  return new Date(toUtcMs(date) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Jumlah hari dari `from` sampai `to`, kedua ujung dihitung (satu hari yang sama = 1). */
export function inclusiveDays(from: string, to: string): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / MS_PER_DAY) + 1;
}

/** `2026-12-07` → `261207`, kunci tanggal order (`Order.dateKey`) menurut zona waktu aplikasi. */
export function dateKeyOf(date: string): string {
  return `${date.slice(2, 4)}${date.slice(5, 7)}${date.slice(8, 10)}`;
}

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function localParts(at: Date, timeZone: string): LocalParts {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const part = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: part('year'),
    month: part('month'),
    day: part('day'),
    hour: part('hour'),
    minute: part('minute'),
    second: part('second'),
  };
}

/** Tanggal setempat `YYYY-MM-DD` pada instan `now`. @throws RangeError bila zona waktu tidak dikenal. */
export function localToday(now: Date, timeZone: string): string {
  const { year, month, day } = localParts(now, timeZone);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Selisih jam setempat terhadap UTC (menit) pada instan `at`. */
function offsetMinutes(at: Date, timeZone: string): number {
  const p = localParts(at, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const truncated = Math.floor(at.getTime() / 1000) * 1000;
  return Math.round((asUtc - truncated) / MS_PER_MINUTE);
}

/**
 * Instan UTC saat hari setempat `date` dimulai (pukul 00:00 waktu setempat). Dihitung dua kali supaya
 * zona dengan perubahan jam (DST) tetap tepat; Indonesia tidak punya DST, tetapi zona waktu dari
 * pengaturan bisa berupa nama IANA mana pun.
 */
export function localDayStartUtc(date: string, timeZone: string): Date {
  const guess = toUtcMs(date);
  const first = guess - offsetMinutes(new Date(guess), timeZone) * MS_PER_MINUTE;
  return new Date(guess - offsetMinutes(new Date(first), timeZone) * MS_PER_MINUTE);
}
