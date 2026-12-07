import { OrderStatus, ServiceType } from '@prisma/client';
import {
  SERVICE_LABEL,
  formatKm,
  formatLocalDateTime,
  formatRupiah,
} from '../orders/order-messages';
import { formatDailyNumber } from '../orders/order-code';
import { LossReason } from './dispatch.ranking';

const label = (dailyNumber: number): string => formatDailyNumber(dailyNumber);

/**
 * `6281234567890` → `0812-3456-7890`. Hanya tampilan: tanda hubung membuat nomor mudah dibaca dan
 * disentuh untuk menelepon di Telegram. Nomor yang bentuknya tak dikenal ditampilkan apa adanya.
 */
export function formatPhoneDisplay(phone: string): string {
  const local = phone.startsWith('62') ? `0${phone.slice(2)}` : phone;
  return /^0\d{9,12}$/.test(local) ? local.replace(/^(\d{4})(\d{4})(\d+)$/, '$1-$2-$3') : phone;
}

export interface RoundPost {
  dailyNumber: number;
  service: ServiceType;
  pickupZoneName: string;
  /** Nama patokan, atau `null` untuk titik bebas (alamat customer tidak boleh di grup). */
  pickupLandmark: string | null;
  dropLandmark: string | null;
  distanceMeters: number;
  fare: number;
  isOutOfZone: boolean;
  estPurchase: number | null;
  windowSec: number;
  attempt: number;
}

/**
 * Pesan di Grup Order. Memuat area dan patokan saja: nomor dan alamat customer tidak pernah diposting
 * di grup (NFR-05); detailnya baru dikirim lewat DM ke driver yang ditetapkan.
 */
export function roundPostMessage(post: RoundPost): string {
  const head =
    post.attempt > 1
      ? `🔔 ORDER ${label(post.dailyNumber)} (belum ada yang mengambil)`
      : `🛵 ORDER ${label(post.dailyNumber)}`;
  const lines = [
    `${head} — ${SERVICE_LABEL[post.service]}`,
    `Zona jemput: ${post.pickupZoneName}`,
    `Jemput: ${post.pickupLandmark ?? 'titik di luar patokan'}`,
    `Tujuan: ${post.dropLandmark ?? 'titik di luar patokan'}`,
    `Jarak ${formatKm(post.distanceMeters)} · Tarif ${formatRupiah(post.fare)}${post.isOutOfZone ? ' · luar zona' : ''}`,
  ];
  if (post.estPurchase !== null) lines.push(`Perkiraan belanja ${formatRupiah(post.estPurchase)}`);
  lines.push('', `Tekan AMBIL dalam ${post.windowSec} detik bila siap.`);
  return lines.join('\n');
}

export const groupAssignedMessage = (
  dailyNumber: number,
  driverName: string,
  plate: string,
): string => `✅ ${label(dailyNumber)} → ${driverName} (${plate})`;

export const groupExpiredMessage = (dailyNumber: number, willRetry: boolean): string =>
  willRetry
    ? `⌛ ${label(dailyNumber)} belum ada yang mengambil. Dicari ulang.`
    : `⌛ ${label(dailyNumber)} tidak ada yang mengambil. Admin akan menanganinya.`;

export const groupManualAssignedMessage = (
  dailyNumber: number,
  driverName: string,
  plate: string,
): string => `✅ ${label(dailyNumber)} → ${driverName} (${plate}) (manual)`;

export const adminReassignedDm = (dailyNumber: number): string =>
  `Order ${label(dailyNumber)} dialihkan admin ke driver lain. Anda kembali ON.`;

export const adminStepDm = (dailyNumber: number, stepText: string): string =>
  `Admin mengubah status order ${label(dailyNumber)} atas nama Anda: ${stepText}.`;

export const groupCancelledMessage = (dailyNumber: number): string =>
  `🚫 ${label(dailyNumber)} dibatalkan.`;

export const reminderDm = (dailyNumber: number): string =>
  `🔔 Order ${label(dailyNumber)} belum ada yang mengambil. Bila Anda siap, tekan AMBIL di grup order.`;

export interface WinnerDetail {
  dailyNumber: number;
  service: ServiceType;
  customerName: string | null;
  customerPhone: string;
  pickupText: string;
  dropText: string;
  distanceMeters: number;
  fare: number;
  estPurchase: number | null;
  note: string | null;
  scheduledAt: Date | null;
  timeZone: string;
  /** Status order saat pesan dibuat; menentukan petunjuk langkah berikutnya. Bawaan: baru ditetapkan. */
  status?: OrderStatus;
}

/** Petunjuk langkah berikutnya untuk driver, menurut status order. */
const STATUS_HINT: Readonly<Partial<Record<OrderStatus, string>>> = {
  ASSIGNED: 'Tekan OTW saat berangkat menjemput.',
  HEADING_PICKUP: 'Status: OTW menuju titik jemput. Tekan JEMPUT setelah customer naik.',
  ON_TRIP: 'Status: dalam perjalanan. Tekan SELESAI setelah tiba.',
  COMPLETED: 'Status: selesai ✅ Terima kasih.',
  CANCELLED: 'Status: order dibatalkan.',
};

/** DM rinci untuk driver yang ditetapkan: satu-satunya tempat nomor dan alamat customer dikirim (NFR-05). */
export function winnerDm(order: WinnerDetail): string {
  const lines = [
    `✅ Order ${label(order.dailyNumber)} untuk Anda — ${SERVICE_LABEL[order.service]}`,
    '',
    `Customer: ${order.customerName ?? '-'} · ${formatPhoneDisplay(order.customerPhone)}`,
    `Jemput: ${order.pickupText}`,
    `Tujuan: ${order.dropText}`,
    `Jarak ${formatKm(order.distanceMeters)} · Tarif ${formatRupiah(order.fare)}`,
  ];
  if (order.estPurchase !== null)
    lines.push(`Perkiraan belanja ${formatRupiah(order.estPurchase)}`);
  if (order.scheduledAt)
    lines.push(`Jadwal jemput: ${formatLocalDateTime(order.scheduledAt, order.timeZone)}`);
  if (order.note) lines.push(`Catatan: ${order.note}`);
  lines.push('', STATUS_HINT[order.status ?? 'ASSIGNED'] ?? '');
  return lines.join('\n').trimEnd();
}

const LOSS_TEXT: Readonly<Record<LossReason | 'INELIGIBLE', string>> = {
  LOST_ZONE: 'ada driver yang lebih dekat ke zona jemput',
  LOST_ORDERS: 'ada driver dengan order hari ini lebih sedikit',
  LOST_WAIT: 'ada driver yang lebih lama menunggu',
  LOST_TIME: 'ada driver yang menekan AMBIL lebih dulu',
  INELIGIBLE:
    'status Anda tidak memenuhi syarat saat ronde ditutup (harus ON dan tanpa order aktif)',
};

export const loserDm = (dailyNumber: number, reason: LossReason | 'INELIGIBLE'): string =>
  `Order ${label(dailyNumber)} diambil driver lain: ${LOSS_TEXT[reason]}.`;

export const orderCancelledDm = (dailyNumber: number): string =>
  `🚫 Order ${label(dailyNumber)} dibatalkan oleh admin. Anda kembali berstatus ON.`;

export const MESSAGES = {
  noActiveOrder: 'Anda tidak punya order berjalan.',
  notYourOrder: 'Order ini bukan milik Anda lagi.',
  staleStep: 'Langkah ini sudah tidak berlaku. Berikut keadaan order terbaru.',
  notLinked: 'Akun Telegram ini belum tertaut ke driver.',
  notActive: 'Akun Anda belum aktif atau sedang ditangguhkan.',
  recorded: 'Minat tercatat. Tunggu hasilnya sebentar lagi.',
  alreadyTapped: 'Anda sudah menekan AMBIL untuk order ini.',
  roundClosed: 'Order ini sudah tidak menerima pengambilan.',
  notReady: 'Anda harus berstatus ON (READY) dulu. Ketik /menu di chat pribadi bot.',
  excluded: 'Anda tidak bisa mengambil order ini lagi.',
} as const;

const CANCEL_TEXT = {
  bike: 'motor bermasalah',
  ill: 'sakit atau darurat',
  other: 'alasan lain',
} as const;

export const cancelReasonText = (reason: keyof typeof CANCEL_TEXT): string => CANCEL_TEXT[reason];

export const driverCancelledDm = (dailyNumber: number, zoneName: string | null): string =>
  `Anda membatalkan order ${label(dailyNumber)}. Order dicarikan driver lain.\n` +
  (zoneName
    ? `Anda kembali ON di ${zoneName}.`
    : 'Anda kembali OFF karena zona Anda tidak diketahui.');

export const afterDoneMessage = (dailyNumber: number, zoneName: string | null): string =>
  `✅ Order ${label(dailyNumber)} selesai. Terima kasih!\n` +
  (zoneName ? `Masih standby di ${zoneName}?` : 'Pilih zona untuk standby lagi.');

export const todaySummary = (completed: number): string => `Hari ini: ${completed} order selesai.`;
