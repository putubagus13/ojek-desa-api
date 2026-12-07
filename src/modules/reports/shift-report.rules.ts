const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

export interface ShiftRow {
  id: string;
  user: { id: string; name: string };
  startedAt: Date;
  endedAt: Date | null;
  lateMinutes: number;
}

export interface ShiftOrderRow {
  id: string;
  createdById: string;
  createdAt: Date;
  prepayRequired: boolean;
}

export interface ConfirmRow {
  orderId: string;
  at: Date;
}

export interface ShiftReportRow {
  shiftId: string;
  user: { id: string; name: string };
  startedAt: Date;
  endedAt: Date | null;
  /** Menit terlambat masuk shift (FR-SHF-01); 0 selama jadwal shift belum dipakai. */
  lateMinutes: number;
  ordersCreated: number;
  /** Order yang sudah dikonfirmasi dan dihitung waktu responsnya (tanpa order wajib transfer). */
  confirmedOrders: number;
  /** Rata-rata detik dari order dibuat sampai dikonfirmasi; null bila belum ada. */
  avgConfirmSec: number | null;
  /** Konfirmasi yang lebih lambat dari batas `report.slowConfirmMin`. */
  slowConfirmations: number;
}

/**
 * Laporan per shift admin (FR-RPT-03). Order milik shift adalah yang dibuat pemiliknya selama shift
 * berjalan (shift yang masih aktif dihitung sampai `now`). Waktu respons = dibuat → konfirmasi; order
 * wajib transfer tidak dihitung karena konfirmasinya memang menunggu transfer customer, bukan admin.
 */
export function buildShiftReport(input: {
  shifts: readonly ShiftRow[];
  orders: readonly ShiftOrderRow[];
  confirms: readonly ConfirmRow[];
  slowConfirmMin: number;
  now: Date;
}): ShiftReportRow[] {
  const confirmAt = new Map(input.confirms.map((c) => [c.orderId, c.at]));
  const slowAfterSec = input.slowConfirmMin * SECONDS_PER_MINUTE;

  return input.shifts.map((shift) => {
    const end = shift.endedAt ?? input.now;
    const own = input.orders.filter(
      (o) =>
        o.createdById === shift.user.id && o.createdAt >= shift.startedAt && o.createdAt <= end,
    );
    const delays = own.flatMap((order) => {
      const at = confirmAt.get(order.id);
      if (!at || order.prepayRequired) return [];
      return [Math.max(0, Math.round((at.getTime() - order.createdAt.getTime()) / MS_PER_SECOND))];
    });
    const average =
      delays.length === 0 ? null : delays.reduce((sum, d) => sum + d, 0) / delays.length;
    return {
      shiftId: shift.id,
      user: shift.user,
      startedAt: shift.startedAt,
      endedAt: shift.endedAt,
      lateMinutes: shift.lateMinutes,
      ordersCreated: own.length,
      confirmedOrders: delays.length,
      avgConfirmSec: average === null ? null : Math.round(average),
      slowConfirmations: delays.filter((d) => d > slowAfterSec).length,
    };
  });
}
