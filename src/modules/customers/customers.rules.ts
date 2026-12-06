const MIN_PHONE_FRAGMENT_DIGITS = 3;
const COUNTRY_CODE = '62';

/**
 * Mengubah kata kunci pencarian menjadi pola nomor (`62…`) bila isinya hanya potongan nomor
 * telepon; selain itu null (dicari sebagai nama). Awalan `0` dan `8` diperlakukan sebagai awal nomor
 * seperti pada `normalizePhone`, sehingga "0812" menemukan `62812…`. Potongan tengah ("3456") dipakai apa adanya.
 */
export function phoneSearchTerm(query: string): string | null {
  const compact = query.trim().replace(/[\s\-.()]/g, '');
  if (!/^\+?\d+$/.test(compact)) return null;

  let digits = compact.replace(/^\+/, '');
  if (digits.length < MIN_PHONE_FRAGMENT_DIGITS) return null;
  if (digits.startsWith('0')) digits = `${COUNTRY_CODE}${digits.slice(1)}`;
  else if (digits.startsWith('8')) digits = `${COUNTRY_CODE}${digits}`;
  return digits;
}
