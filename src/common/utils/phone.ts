const COUNTRY_CODE = '62';
/** Nomor seluler Indonesia: 62 + 8xx + 8–11 digit lagi → total 11–14 digit. */
const MOBILE_PATTERN = /^628\d{8,11}$/;
const MIN_MASKABLE_LENGTH = 9;
const VISIBLE_PREFIX = 5;
const VISIBLE_SUFFIX = 3;

/**
 * Menyeragamkan nomor WhatsApp ke format `62xxxxxxxxxx` (FR-CUS-01): membuang spasi, strip, titik,
 * kurung, dan `+`; `0812…`, `+62812…`, `812…` menjadi `62812…`; angka nol salah ketik setelah kode negara
 * (`+62 0812…`) dibuang. Mengembalikan `null` bila bukan nomor seluler Indonesia yang wajar.
 */
export function normalizePhone(input: string): string | null {
  const compact = input.trim().replace(/[\s\-.()]/g, '');
  if (!/^\+?\d+$/.test(compact)) return null;

  let digits = compact.replace(/^\+/, '');
  if (digits.startsWith('0')) digits = `${COUNTRY_CODE}${digits.slice(1)}`;
  else if (digits.startsWith('8')) digits = `${COUNTRY_CODE}${digits}`;
  if (digits.startsWith(`${COUNTRY_CODE}0`))
    digits = `${COUNTRY_CODE}${digits.slice(COUNTRY_CODE.length + 1)}`;

  return MOBILE_PATTERN.test(digits) ? digits : null;
}

/**
 * Menyamarkan nomor untuk log dan audit (`62812****789`). Nomor lengkap hanya boleh tampil di
 * dashboard dan DM driver yang ditetapkan (NFR-05).
 */
export function maskPhone(phone: string): string {
  if (phone.length < MIN_MASKABLE_LENGTH) return '****';
  return `${phone.slice(0, VISIBLE_PREFIX)}****${phone.slice(-VISIBLE_SUFFIX)}`;
}
