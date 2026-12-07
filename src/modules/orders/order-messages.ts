import { OrderStatus, ServiceType } from '@prisma/client';
import { OrderMessageItem } from './dto/orders.dto';
import { formatDailyNumber } from './order-code';

/** Nama layanan di teks ke customer. Nama resmi produk masih Q1 di PRD; ubah di sini bila sudah ditetapkan. */
const BRAND_NAME = 'Ojek Desa';

export const SERVICE_LABEL: Record<ServiceType, string> = {
  OJEK: 'Ojek',
  ANTAR: 'Antar barang',
  TITIP: 'Titip beli',
  MAKAN: 'Pesan makan',
  SEKOLAH: 'Antar-jemput sekolah',
};

export interface OrderMessageInput {
  dailyNumber: number;
  service: ServiceType;
  customerName: string | null;
  pickupText: string;
  dropText: string;
  distanceMeters: number;
  fare: number;
  scheduledAt: Date | null;
  prepayRequired: boolean;
  /** Hanya untuk layanan yang bisa ditalangi (TITIP/MAKAN). */
  talangan: { fee: number; limit: number } | null;
  timeZone: string;
}

/** `27500` → `Rp27.500`. */
export function formatRupiah(value: number): string {
  return `Rp${Math.round(value).toLocaleString('id-ID')}`;
}

/** `5200` → `5,2 km`; bilangan bulat tanpa desimal (`5 km`). */
export function formatKm(meters: number): string {
  const km = Math.round(meters / 100) / 10;
  return `${String(km).replace('.', ',')} km`;
}

/** Contoh: `Senin, 7 Des 2026 pukul 14.30`, menurut zona waktu aplikasi. */
export function formatLocalDateTime(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('id-ID', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('weekday')}, ${part('day')} ${part('month')} ${part('year')} pukul ${part('hour')}.${part('minute')}`;
}

/** `Halo Kak Sari,`; hanya nama depan, dan tanpa nama bila kosong. */
function greeting(name: string | null): string {
  const first = name?.trim().split(/\s+/)[0];
  return first ? `Kak ${first}` : 'Kak';
}

/** Teks konfirmasi tarif untuk disalin admin ke WhatsApp (FR-ORD-07). Tanpa nomor telepon customer. */
export function confirmationMessage(input: OrderMessageInput): string {
  const lines = [
    `Halo ${greeting(input.customerName)}, ini konfirmasi pesanan ${BRAND_NAME} ${formatDailyNumber(input.dailyNumber)} (${SERVICE_LABEL[input.service]}).`,
    `Jemput: ${input.pickupText}`,
    `Tujuan: ${input.dropText}`,
    `Jarak: ${formatKm(input.distanceMeters)}`,
    `Tarif: ${formatRupiah(input.fare)}`,
  ];
  if (input.scheduledAt) {
    lines.push(`Jadwal jemput: ${formatLocalDateTime(input.scheduledAt, input.timeZone)}`);
  }
  if (input.talangan) {
    lines.push(
      `Fee talangan: ${formatRupiah(input.talangan.fee)}. Belanja ditalangi driver (maks. ${formatRupiah(input.talangan.limit)}) dan ditagih sesuai nota.`,
    );
  }
  if (input.prepayRequired) {
    lines.push('Untuk pesanan ini mohon transfer dulu sebelum kami proses.');
  }
  lines.push('Apakah sudah sesuai? Balas YA agar kami proses.');
  return lines.join('\n');
}

export function searchingDriverMessage(input: OrderMessageInput): string {
  return `Pesanan ${BRAND_NAME} ${formatDailyNumber(input.dailyNumber)} sedang kami carikan driver, ${greeting(input.customerName)}. Mohon ditunggu sebentar, kami kabari begitu driver didapat.`;
}

export function thanksMessage(input: OrderMessageInput): string {
  return `Terima kasih ${greeting(input.customerName)} sudah memakai ${BRAND_NAME}. Pesanan ${formatDailyNumber(input.dailyNumber)} sudah selesai. Kritik dan saran kami tunggu ya.`;
}

export interface OrderMessagesInput extends OrderMessageInput {
  driver: { name: string; vehicle: string; plate: string } | null;
  /** Sudah pernah ada penetapan lain sebelum driver yang sekarang. */
  driverReplaced: boolean;
}

type Driver = NonNullable<OrderMessagesInput['driver']>;

const driverLine = ({ name, vehicle, plate }: Driver): string => `${name}, ${vehicle} (${plate})`;

export function driverInfoMessage(input: OrderMessageInput, driver: Driver): string {
  return `Halo ${greeting(input.customerName)}, pesanan ${BRAND_NAME} ${formatDailyNumber(input.dailyNumber)} sudah mendapat driver.\nDriver: ${driverLine(driver)}`;
}

export function driverChangedMessage(input: OrderMessageInput, driver: Driver): string {
  return `Mohon maaf ${greeting(input.customerName)}, driver pesanan ${BRAND_NAME} ${formatDailyNumber(input.dailyNumber)} kami diganti.\nDriver pengganti: ${driverLine(driver)}`;
}

/** Kabar tentang driver; hanya selama order dipegang driver. */
function driverMessages(status: OrderStatus, input: OrderMessagesInput): OrderMessageItem[] {
  const { driver, driverReplaced } = input;
  if (!driver || !['ASSIGNED', 'HEADING_PICKUP', 'ON_TRIP'].includes(status)) return [];
  // Di perjalanan, customer sudah bersama driver penggantinya.
  if (driverReplaced && status !== 'ON_TRIP') {
    const text = driverChangedMessage(input, driver);
    return [{ type: 'DRIVER_CHANGED', title: 'Driver diganti', text }];
  }
  return [{ type: 'DRIVER_INFO', title: 'Info driver', text: driverInfoMessage(input, driver) }];
}

/** Teks siap salin yang relevan untuk status order saat ini (FR-ORD-07). */
export function orderMessages(status: OrderStatus, input: OrderMessagesInput): OrderMessageItem[] {
  const messages: OrderMessageItem[] = [];
  if (status === 'NEW' || status === 'CONFIRMED') {
    const text = confirmationMessage(input);
    messages.push({ type: 'CONFIRMATION', title: 'Konfirmasi tarif', text });
  }
  if (status === 'CONFIRMED' || status === 'WAITING_DRIVER') {
    const text = searchingDriverMessage(input);
    messages.push({ type: 'SEARCHING_DRIVER', title: 'Mencari driver', text });
  }
  if (status === 'COMPLETED') {
    messages.push({ type: 'THANKS', title: 'Terima kasih', text: thanksMessage(input) });
  }
  return [...messages, ...driverMessages(status, input)];
}
