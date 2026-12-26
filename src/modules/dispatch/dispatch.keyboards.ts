import { OrderStatus } from '@prisma/client';
import { LatLng } from '../../common/utils/coordinates';
import { CancelReason, StatusStep, buildDispatchCallback } from './dispatch-callback';

export interface KeyboardButton {
  text: string;
  callback: string;
}

/** Tombol yang membuka tautan (aplikasi peta), bukan callback ke bot. */
export interface UrlButton {
  text: string;
  url: string;
}

/** Pin peta jemput dan tujuan; `null` bila titik itu patokan atau tanpa pin. */
export interface MapPoints {
  pickup: LatLng | null;
  drop: LatLng | null;
}

/** Tombol peta hanya selama driver masih perlu menuju titik (sama dengan status yang punya langkah berikutnya). */
const MAP_STATUSES: ReadonlySet<OrderStatus> = new Set(['ASSIGNED', 'HEADING_PICKUP', 'ON_TRIP']);

const MAP_COORDINATE_DECIMALS = 6;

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

/**
 * Tautan Google Maps ke satu titik; membuka aplikasi peta di ponsel driver. Enam desimal (±0,1 m)
 * dan `toFixed` supaya angka kecil tidak berubah menjadi notasi ilmiah yang tidak dipahami peta.
 */
export function googleMapsUrl({ lat, lng }: LatLng): string {
  const at = `${lat.toFixed(MAP_COORDINATE_DECIMALS)},${lng.toFixed(MAP_COORDINATE_DECIMALS)}`;
  return `https://www.google.com/maps/search/?api=1&query=${at}`;
}

/**
 * Satu baris tombol peta untuk DM driver: titik jemput dan/atau tujuan yang punya pin.
 * Kosong bila status tidak membutuhkannya atau tidak ada pin. Hanya DM driver yang ditetapkan
 * yang memakainya; alamat dan peta tidak pernah di Grup Order (NFR-05).
 */
export function mapButtons(status: OrderStatus, points: MapPoints): UrlButton[][] {
  if (!MAP_STATUSES.has(status)) return [];
  const row: UrlButton[] = [];
  if (points.pickup) row.push({ text: '📍 Buka titik jemput', url: googleMapsUrl(points.pickup) });
  if (points.drop) row.push({ text: '📍 Buka titik tujuan', url: googleMapsUrl(points.drop) });
  return row.length > 0 ? [row] : [];
}
