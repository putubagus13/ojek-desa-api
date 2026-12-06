const PLATE_PATTERN = /^([A-Z]{1,2}) ?(\d{1,4}) ?([A-Z]{0,3})$/;

/**
 * Plat nomor Indonesia: 1–2 huruf wilayah, 1–4 angka, 0–3 huruf seri. Hasilnya diseragamkan
 * (`dk1234ab` → `DK 1234 AB`) supaya pencarian dan tampilan konsisten. `null` bila bentuknya tidak dikenal.
 */
export function normalizePlate(input: string): string | null {
  const match = PLATE_PATTERN.exec(input.trim().toUpperCase().replace(/\s+/g, ' '));
  if (!match) return null;
  const [, region = '', digits = '', suffix = ''] = match;
  return [region, digits, suffix].filter((part) => part.length > 0).join(' ');
}
