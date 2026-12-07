import { DriverWorkStatus } from '@prisma/client';
import { DriverCallback, buildCallback } from './driver-callback';

export interface ZoneOption {
  code: string;
  name: string;
}

export interface MenuDriver {
  name: string;
  workStatus: DriverWorkStatus;
  zone: ZoneOption | null;
  /** Lama READY menunggu (menit), bila sedang READY. */
  waitingMinutes: number | null;
}

export interface ButtonSpec {
  text: string;
  callback: string;
}

export interface Menu {
  text: string;
  /** Baris tombol; setiap baris maksimal dua tombol agar enak ditekan di HP. */
  rows: ButtonSpec[][];
}

const BUTTONS_PER_ROW = 2;

const button = (text: string, callback: DriverCallback): ButtonSpec => ({
  text,
  callback: buildCallback(callback),
});

function chunk<T>(items: T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size) rows.push(items.slice(i, i + size));
  return rows;
}

/** Satu baris status yang dibaca driver di bagian atas menu. */
export function statusLine(driver: MenuDriver): string {
  switch (driver.workStatus) {
    case 'READY': {
      const wait =
        driver.waitingMinutes === null ? '' : `, menunggu ${driver.waitingMinutes} menit`;
      return `Status: ON di ${driver.zone?.name ?? '-'}${wait}`;
    }
    case 'BUSY':
      return 'Status: sedang mengantar order';
    case 'BREAK':
      return 'Status: istirahat';
    case 'UNRESPONSIVE':
      return 'Status: tidak merespons (tekan ON untuk kembali siap)';
    case 'OFF':
      return 'Status: OFF';
  }
}

const onButtons = (zones: ZoneOption[]): ButtonSpec[] =>
  zones.map((zone) => button(`ON di ${zone.name}`, { type: 'ON', zoneCode: zone.code }));

/**
 * Menu utama sesuai status kerja (PRD 8.3). Tombol hanya yang berlaku untuk status itu, sehingga
 * driver tidak perlu menebak. `notice` adalah catatan hasil aksi terakhir (mis. penolakan).
 */
export function buildMenu(driver: MenuDriver, zones: ZoneOption[], notice?: string): Menu {
  const lines = [`Halo, ${driver.name}.`, statusLine(driver)];
  if (notice) lines.push('', notice);
  const rows: ButtonSpec[][] = [];

  switch (driver.workStatus) {
    case 'OFF':
      lines.push('', 'Pilih zona untuk mulai menerima order:');
      rows.push(...chunk(onButtons(zones), BUTTONS_PER_ROW));
      break;
    case 'READY': {
      const others = zones.filter((zone) => zone.code !== driver.zone?.code);
      rows.push([button('Istirahat', { type: 'BREAK' }), button('OFF', { type: 'OFF' })]);
      rows.push(
        ...chunk(
          others.map((zone) =>
            button(`Pindah ke ${zone.name}`, { type: 'MOVE', zoneCode: zone.code }),
          ),
          BUTTONS_PER_ROW,
        ),
      );
      break;
    }
    case 'BREAK':
    case 'UNRESPONSIVE':
      lines.push('', 'Pilih zona untuk kembali siap, atau OFF bila selesai bekerja:');
      rows.push(...chunk(onButtons(zones), BUTTONS_PER_ROW), [button('OFF', { type: 'OFF' })]);
      break;
    case 'BUSY':
      lines.push('', 'Selesaikan order yang sedang berjalan dulu.');
      break;
  }
  return { text: lines.join('\n'), rows };
}

export const MESSAGES = {
  welcome:
    'Selamat datang di bot driver Ojek Desa.\n\nAkun Anda belum tertaut. Minta link aktivasi ke pengelola, lalu buka link itu dari HP ini.',
  help: [
    'Bantuan driver',
    '',
    '/menu — status kerja: ON di zona, istirahat, OFF, pindah zona',
    '/order — order yang sedang berjalan dan ringkasan hari ini',
    '/bantuan — pesan ini',
    '',
    'Masalah akun atau HP baru? Hubungi pengelola untuk dibuatkan link aktivasi baru.',
  ].join('\n'),
  unknownCommand:
    'Perintah tidak dikenal. Ketik /menu untuk status kerja atau /bantuan untuk panduan.',
  notLinked: 'Akun Telegram ini belum tertaut ke driver. Minta link aktivasi ke pengelola.',
  linkInvalid:
    'Link aktivasi tidak valid atau sudah kedaluwarsa. Minta link aktivasi baru ke pengelola.',
  telegramTaken:
    'Akun Telegram ini sudah tertaut ke driver lain. Hubungi pengelola bila ini kesalahan.',
  unknownButton: 'Tombol ini sudah tidak berlaku. Ketik /menu untuk menu terbaru.',
  zoneMissing: 'Zona tidak ditemukan. Ketik /menu untuk daftar zona terbaru.',
  busy: 'Anda sedang mengantar order, status belum bisa diubah.',
  notReady: 'Aksi ini hanya bisa saat Anda sedang ON. Pilih zona dulu.',
  changed: 'Status baru saja berubah. Berikut keadaan terbaru.',
} as const;

export const linkedMessage = (name: string): string =>
  `Akun berhasil ditautkan atas nama ${name}.\n\nSekarang menunggu pengelola mengaktifkan akun Anda. Setelah aktif, ketik /menu untuk mulai.`;

export const NOTICE_BY_ACTION: Readonly<Record<DriverCallback['type'], string>> = {
  ON: 'Anda sekarang ON dan siap menerima order.',
  MOVE: 'Zona Anda sudah dipindah.',
  BREAK: 'Anda sedang istirahat.',
  OFF: 'Anda sekarang OFF.',
  IDLE_OK: 'Terima kasih, Anda tetap ON.',
};
