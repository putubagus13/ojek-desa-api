import { ServiceHours } from '../service-hours/service-hours.rules';

/** Tombol jawaban pertanyaan "masih standby?" (callback `idl` dan `off`). */
export const IDLE_CONFIRM_LABEL = 'Ya, masih standby';
export const IDLE_OFF_LABEL = 'OFF';

export const idleQuestionMessage = (answerMin: number): string =>
  [
    'Masih standby?',
    '',
    `Sudah cukup lama tidak ada aktivitas. Tekan "${IDLE_CONFIRM_LABEL}" dalam ${answerMin} menit agar tetap menerima order, atau OFF bila sudah selesai.`,
    'Tanpa jawaban, status Anda berubah menjadi tidak merespons dan Anda tidak ditawari order.',
  ].join('\n');

export const idleExpiredMessage = (): string =>
  'Anda tidak menjawab, jadi status berubah menjadi tidak merespons dan tidak ditawari order. Ketik /menu lalu pilih zona untuk kembali ON.';

/** Pengingat 15 menit sebelum tutup; driver yang sedang mengantar diminta menyelesaikan order. */
export const closeReminderMessage = (closeAt: string, busy: boolean): string =>
  busy
    ? `Layanan tutup pukul ${closeAt}. Selesaikan order yang sedang berjalan; setelah itu status Anda otomatis OFF.`
    : `Layanan tutup pukul ${closeAt} (15 menit lagi). Setelah itu status Anda otomatis OFF.`;

export const closedNotice = (openAt: string): string =>
  `Layanan sudah tutup, status Anda otomatis OFF. Layanan buka lagi pukul ${openAt}.`;

/** Penolakan tombol ON di luar jam layanan. */
export const serviceClosedRefusal = (hours: ServiceHours): string =>
  `Layanan sedang tutup. Jam layanan ${hours.openAt}–${hours.closeAt}; Anda bisa ON mulai pukul ${hours.openAt}.`;
