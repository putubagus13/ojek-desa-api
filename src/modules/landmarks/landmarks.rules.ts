const nameCollator = new Intl.Collator('id', { sensitivity: 'base', numeric: true });

/**
 * Urutan nama untuk dibaca manusia: alfabet tanpa membedakan huruf besar/kecil, dan angka
 * diurutkan sebagai bilangan ("SD 2" sebelum "SD 10"). Collation bawaan database bersifat
 * biner (huruf besar selalu mendahului huruf kecil), jadi pengurutan dilakukan di sini.
 */
export function compareNames(
  a: { name: string; id: string },
  b: { name: string; id: string },
): number {
  return nameCollator.compare(a.name, b.name) || a.id.localeCompare(b.id);
}

const COORDINATE_DECIMALS = 6;
const SCALE = 10 ** COORDINATE_DECIMALS;

/** 6 desimal ≈ 0,1 m: lebih dari cukup untuk patokan, dan menghindari ekor desimal aneh. */
export function roundCoordinate(value: number): number {
  const rounded = Math.round(value * SCALE) / SCALE;
  return rounded === 0 ? 0 : rounded; // hindari -0
}

/** Titik (0, 0) hampir pasti form yang belum diisi, bukan lokasi di desa. */
export function isNullIsland(lat: number, lng: number): boolean {
  return lat === 0 && lng === 0;
}

/**
 * Apakah perubahan menggeser lokasi patokan. Jarak hasil hitung otomatis miliknya menjadi
 * basi bila ya, dan harus dihapus agar tidak dipakai untuk tarif.
 */
export function coordinatesChanged(
  before: { lat: number; lng: number },
  patch: { lat?: number; lng?: number },
): boolean {
  const latChanged =
    patch.lat !== undefined && roundCoordinate(patch.lat) !== roundCoordinate(before.lat);
  const lngChanged =
    patch.lng !== undefined && roundCoordinate(patch.lng) !== roundCoordinate(before.lng);
  return latChanged || lngChanged;
}
