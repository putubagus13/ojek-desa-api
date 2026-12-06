import { OrderStatus } from '@prisma/client';

/** Id cuid Prisma: huruf kecil dan angka. Pola ketat karena data tombol bisa dipalsukan klien. */
const ID = /^[a-z0-9]{20,32}$/;
const ZONE_CODE = /^[A-Z0-9]{1,16}$/;

export type StatusStep = 'otw' | 'pick' | 'done';
export type CancelReason = 'bike' | 'ill' | 'other';

export type DispatchCallback =
  | { type: 'TAKE'; roundId: string }
  | { type: 'STATUS'; orderId: string; step: StatusStep }
  | { type: 'CANCEL'; orderId: string; reason: CancelReason }
  | { type: 'STAY'; zoneCode: string };

const STEPS: readonly StatusStep[] = ['otw', 'pick', 'done'];
const REASONS: readonly CancelReason[] = ['bike', 'ill', 'other'];

/** Status tujuan tiap langkah tombol driver: OTW → JEMPUT → SELESAI (PRD 8.2). */
export const STEP_TARGET: Readonly<Record<StatusStep, OrderStatus>> = {
  otw: 'HEADING_PICKUP',
  pick: 'ON_TRIP',
  done: 'COMPLETED',
};

/** Mengurai `amb:`, `st:`, `cxl:`, `stay:`; bentuk lain menghasilkan `null`. */
export function parseDispatchCallback(data: string): DispatchCallback | null {
  const parts = data.split(':');
  const [action, first, second] = parts;
  if (first === undefined) return null;

  if (action === 'amb' && parts.length === 2 && ID.test(first))
    return { type: 'TAKE', roundId: first };
  if (action === 'stay' && parts.length === 2 && ZONE_CODE.test(first))
    return { type: 'STAY', zoneCode: first };
  if (parts.length !== 3 || !ID.test(first)) return null;
  if (action === 'st') {
    const step = STEPS.find((s) => s === second);
    return step ? { type: 'STATUS', orderId: first, step } : null;
  }
  if (action === 'cxl') {
    const reason = REASONS.find((r) => r === second);
    return reason ? { type: 'CANCEL', orderId: first, reason } : null;
  }
  return null;
}

/** Membentuk data tombol; batas 64 byte Telegram dijaga agar tombol tidak diam-diam gagal. */
export function buildDispatchCallback(callback: DispatchCallback): string {
  const data = text(callback);
  if (Buffer.byteLength(data, 'utf8') > 64) throw new RangeError('callback_data melebihi 64 byte');
  return data;
}

function text(callback: DispatchCallback): string {
  switch (callback.type) {
    case 'TAKE':
      return `amb:${callback.roundId}`;
    case 'STATUS':
      return `st:${callback.orderId}:${callback.step}`;
    case 'CANCEL':
      return `cxl:${callback.orderId}:${callback.reason}`;
    case 'STAY':
      return `stay:${callback.zoneCode}`;
  }
}
