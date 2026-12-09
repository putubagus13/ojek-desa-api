/**
 * Batas titik per permintaan matriks. Sama dengan `--max-table-size 100` pada OSRM dan `matrix.max_points`
 * pada gateway peta (`/v1/meta`); menaikkannya berarti mengubah ketiganya.
 */
export const ROUTING_MAX_POINTS = 100;

/** Menunggu layanan routing lebih lama dari ini dianggap gagal, agar permintaan admin tidak menggantung. */
export const ROUTING_TIMEOUT_MS = 15_000;

/**
 * Mode perjalanan pada gateway peta. Layanan ini ojek motor, jadi jarak **selalu** dihitung untuk motor;
 * jarak mobil tidak dipakai (keputusan pemilik, 2026-12-09). Sengaja bukan env agar `car` tidak bisa
 * terpasang tanpa sengaja. Mengubahnya mengubah semua jarak otomatis dan karenanya tarif.
 */
export const ROUTING_MODE = 'moto';

/** Koordinat dikirim dengan 6 desimal (± 11 cm), selalu notasi desimal agar tidak jadi `4e-7`. */
export const ROUTING_COORDINATE_DECIMALS = 6;
