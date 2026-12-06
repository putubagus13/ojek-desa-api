const METERS_PER_KM = 1_000;

/** Panjang tabel tarif bawaan (km). Di luar ini dipakai `beyondKmFare`. */
const DEFAULT_TABLE_KM = 50;
const DEFAULT_MINIMUM_FARE = 10_000;
const DEFAULT_MINIMUM_UNTIL_KM = 3;
const DEFAULT_PER_KM_FARE = 2_500;
const DEFAULT_ZONE_LIMIT_KM = 10;
const DEFAULT_OUT_OF_ZONE_PER_KM = 3_750; // 2.500 × 1,5
const DEFAULT_ROUNDING_STEP = 500;

/** Semua angka dalam satuan sistem: rupiah bulat dan meter bulat (NFR-11). */
export interface TariffConfig {
  /**
   * Tarif per kilometer: `kmFares[0]` untuk jarak sampai 1 km, `kmFares[1]` untuk di atas 1 sampai
   * 2 km, dst. Jarak ditagih per km penuh dibulatkan ke atas. Tiap km bebas diberi harga sendiri.
   */
  kmFares: readonly number[];
  /** Tambahan per km di atas ujung tabel. */
  beyondKmFare: number;
  /** Jarak lebih jauh dari ini ditandai luar zona (dipakai dispatch); tidak memengaruhi tarif. */
  zoneLimitMeters: number;
  roundingStep: number;
}

export type FareSource = 'TABLE' | 'BEYOND_TABLE';

export interface FareBreakdown {
  distanceMeters: number;
  /** Km yang ditagih: jarak dibulatkan ke atas per km penuh (minimal 1). */
  billableKm: number;
  source: FareSource;
  /** Tarif sebelum pembulatan ke `roundingStep`. */
  rawFare: number;
  fare: number;
  isOutOfZone: boolean;
}

/**
 * Tabel tarif bawaan yang meniru rumus PRD bagian 6.3 pada tiap kilometer:
 * km 1–3 Rp10.000; km 4–10 bertambah Rp2.500 per km (km ke-10 = Rp27.500); km 11 ke atas
 * km × Rp2.500 × 1,5 dibulatkan ke atas ke kelipatan Rp500. OWNER bebas mengubah tiap kilometer
 * lewat pengaturan; fungsi ini hanya sumber nilai awal.
 */
export function defaultKmFares(): number[] {
  return Array.from({ length: DEFAULT_TABLE_KM }, (_, index) => {
    const km = index + 1;
    if (km <= DEFAULT_MINIMUM_UNTIL_KM) return DEFAULT_MINIMUM_FARE;
    if (km <= DEFAULT_ZONE_LIMIT_KM) {
      return DEFAULT_MINIMUM_FARE + (km - DEFAULT_MINIMUM_UNTIL_KM) * DEFAULT_PER_KM_FARE;
    }
    return ceilToStep(km * DEFAULT_OUT_OF_ZONE_PER_KM, DEFAULT_ROUNDING_STEP);
  });
}

function ceilToStep(value: number, step: number): number {
  return Math.ceil(value / step) * step;
}

const isNonNegativeInt = (value: number): boolean => Number.isInteger(value) && value >= 0;

function assertValidConfig(config: TariffConfig): void {
  const { kmFares, beyondKmFare, zoneLimitMeters, roundingStep } = config;
  if (kmFares.length === 0 || !kmFares.every(isNonNegativeInt)) {
    throw new RangeError('kmFares harus berisi minimal satu harga bilangan bulat ≥ 0');
  }
  if (!isNonNegativeInt(beyondKmFare) || !isNonNegativeInt(zoneLimitMeters)) {
    throw new RangeError('beyondKmFare dan zoneLimitMeters harus bilangan bulat ≥ 0');
  }
  if (!Number.isInteger(roundingStep) || roundingStep < 1) {
    throw new RangeError('roundingStep harus bilangan bulat ≥ 1');
  }
}

/**
 * Menghitung tarif dari tabel per kilometer (FR-TRF-01, FR-TRF-03). Jarak dibulatkan ke atas ke km
 * penuh (3,001 km ditagih sebagai km ke-4), lalu harga km itu diambil dari tabel. Di luar ujung
 * tabel: harga km terakhir + (selisih km × `beyondKmFare`). Hasil dibulatkan ke atas ke
 * kelipatan `roundingStep`.
 *
 * Fungsi murni tanpa akses database; konfigurasi dibaca dari pengaturan oleh pemanggil. Semua
 * hitungan bilangan bulat. Dengan tabel bawaan, kelima contoh PRD tepat; perhatikan bahwa nilai
 * bawaan sengaja mempertahankan lonjakan di km ke-11 (Rp27.500 → Rp41.500) seperti rumus PRD, dan
 * OWNER dapat memperhalusnya dengan mengubah harga per km.
 *
 * @throws RangeError bila jarak bukan bilangan bulat ≥ 0, atau konfigurasi tidak valid.
 */
export function calculateFare(distanceMeters: number, config: TariffConfig): FareBreakdown {
  if (!Number.isInteger(distanceMeters) || distanceMeters < 0) {
    throw new RangeError('distanceMeters harus bilangan bulat ≥ 0');
  }
  assertValidConfig(config);

  const billableKm = Math.max(1, Math.ceil(distanceMeters / METERS_PER_KM));
  const tableSize = config.kmFares.length;
  const inTable = billableKm <= tableSize;
  const lastFare = config.kmFares[tableSize - 1] ?? 0;
  const rawFare = inTable
    ? (config.kmFares[billableKm - 1] ?? 0)
    : lastFare + (billableKm - tableSize) * config.beyondKmFare;

  return {
    distanceMeters,
    billableKm,
    source: inTable ? 'TABLE' : 'BEYOND_TABLE',
    rawFare,
    fare: ceilToStep(rawFare, config.roundingStep),
    isOutOfZone: distanceMeters > config.zoneLimitMeters,
  };
}
