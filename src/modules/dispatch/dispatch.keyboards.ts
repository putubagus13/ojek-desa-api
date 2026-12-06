import { OrderStatus } from '@prisma/client';
import { CancelReason, StatusStep, buildDispatchCallback } from './dispatch-callback';

export interface KeyboardButton {
  text: string;
  callback: string;
}

const STEP_LABEL: Readonly<Record<StatusStep, string>> = {
  otw: '🛵 OTW (berangkat)',
  pick: '📍 Sudah JEMPUT',
  done: '✅ SELESAI',
};

const CANCEL_LABEL: Readonly<Record<CancelReason, string>> = {
  bike: 'Batal: motor bermasalah',
  ill: 'Batal: sakit/darurat',
  other: 'Batal: alasan lain',
};

/** Langkah berikutnya untuk status order saat ini; `null` bila tidak ada tombol lagi. */
const NEXT_STEP: Readonly<Partial<Record<OrderStatus, StatusStep>>> = {
  ASSIGNED: 'otw',
  HEADING_PICKUP: 'pick',
  ON_TRIP: 'done',
};

/** Pembatalan oleh driver hanya sebelum ON_TRIP (FR-ORD-06). */
const CANCELLABLE: ReadonlySet<OrderStatus> = new Set(['ASSIGNED', 'HEADING_PICKUP']);

/**
 * Tombol di DM order untuk driver: satu tombol langkah berikutnya, ditambah tombol batal per alasan
 * selama masih boleh dibatalkan. Baris kosong berarti order sudah selesai/dibatalkan.
 */
export function orderKeyboard(orderId: string, status: OrderStatus): KeyboardButton[][] {
  const rows: KeyboardButton[][] = [];
  const step = NEXT_STEP[status];
  if (step) {
    rows.push([
      {
        text: STEP_LABEL[step],
        callback: buildDispatchCallback({ type: 'STATUS', orderId, step }),
      },
    ]);
  }
  if (CANCELLABLE.has(status)) {
    for (const reason of ['bike', 'ill', 'other'] as const) {
      rows.push([
        {
          text: CANCEL_LABEL[reason],
          callback: buildDispatchCallback({ type: 'CANCEL', orderId, reason }),
        },
      ]);
    }
  }
  return rows;
}
