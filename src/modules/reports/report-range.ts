import { MAX_REPORT_DAYS, addDays, inclusiveDays } from './report-dates';

export interface ReportRange {
  from: string;
  to: string;
}

export type RangeProblem = 'ORDER' | 'TOO_LONG';

/**
 * Menentukan rentang laporan. `to` bawaan hari ini dan `from` bawaan 6 hari sebelum `to` (seminggu
 * terakhir). Rentang terbalik atau lebih lebar dari `MAX_REPORT_DAYS` hari ditolak.
 */
export function resolveRange(
  query: { from?: string | undefined; to?: string | undefined },
  today: string,
): ReportRange | RangeProblem {
  const to = query.to ?? today;
  const from = query.from ?? addDays(to, -6);
  const days = inclusiveDays(from, to);
  if (days < 1) return 'ORDER';
  if (days > MAX_REPORT_DAYS) return 'TOO_LONG';
  return { from, to };
}
