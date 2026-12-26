/** Batas panjang link yang diterima API; link peta yang sah jauh lebih pendek. */
export const MAP_LINK_MAX_LENGTH = 2048;

/** Menunggu satu lompatan link pendek lebih lama dari ini dianggap gagal, agar admin tidak menunggu. */
export const MAP_LINK_TIMEOUT_MS = 5_000;

/** Link pendek Google paling banyak dua kali dialihkan; lebih dari ini dianggap tidak wajar. */
export const MAP_LINK_MAX_REDIRECTS = 3;

/** Host link pendek: satu-satunya yang boleh diikuti redirect-nya oleh server (cegah SSRF). */
export const MAP_LINK_SHORT_HOSTS: ReadonlySet<string> = new Set(['maps.app.goo.gl', 'goo.gl']);

/**
 * Semua host yang dikenal sebagai link peta. Host lain (termasuk halaman persetujuan Google)
 * ditolak, dan setiap `Location` pada redirect diperiksa terhadap daftar ini. Tambah varian
 * regional hanya bila contoh link nyata membuktikan perlunya.
 */
export const MAP_LINK_HOSTS: ReadonlySet<string> = new Set([
  ...MAP_LINK_SHORT_HOSTS,
  'maps.google.com',
  'www.google.com',
  'google.com',
]);

/** Menunggu reverse geocode lebih lama dari ini dianggap gagal; koordinat tetap dipakai tanpa teks. */
export const GEOCODE_TIMEOUT_MS = 5_000;

/** Sama dengan `MAX_TEXT_LENGTH` di `orders.dto.ts`: teks alamat hasil peta harus muat di order. */
export const GEOCODE_TEXT_MAX_LENGTH = 200;
