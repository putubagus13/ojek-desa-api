import { GEOCODE_TEXT_MAX_LENGTH } from './locations.constants';

/** Bagian properti hasil reverse geocode gateway yang dipakai untuk teks alamat. */
export interface GeocodeProperties {
  /** Nama jalan atau tempat. */
  name?: string;
  /** Desa atau kelurahan. */
  city?: string;
  /** Kabupaten atau kota. */
  county?: string;
}

/**
 * Menyusun teks alamat dari properti hasil geocode: jalan/tempat, desa, kabupaten, dipisah koma.
 * Bagian kosong dilewati dan bagian sama yang berurutan tidak digandakan (jalan bernama sama dengan
 * desanya). Hasil dipotong ke batas teks order tanpa menyisakan koma di ujung.
 * @returns teks alamat, atau `null` bila tidak ada bagian yang berguna.
 */
export function formatGeocodeText(properties: GeocodeProperties | undefined): string | null {
  const parts = [properties?.name, properties?.city, properties?.county]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .filter((part, index, all) => part !== all[index - 1]);
  if (parts.length === 0) return null;
  return parts
    .join(', ')
    .slice(0, GEOCODE_TEXT_MAX_LENGTH)
    .replace(/[,\s]+$/, '');
}
