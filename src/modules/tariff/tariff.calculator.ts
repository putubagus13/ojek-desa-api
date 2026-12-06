const METERS_PER_KM = 1_000;
const PERCENT_DIVISOR = 100;

/** Semua angka dalam satuan sistem: rupiah bulat dan meter bulat (NFR-11). */
export interface TariffConfig {
  /** Tarif untuk jarak sampai `baseMeters`. */
  minFare: number;
  baseMeters: number;
  /** Tambahan per km (dibulatkan ke atas per km penuh) di atas `baseMeters`. */
  perKmFare: number;
  /** Batas zona: lebih jauh dari ini dihitung sebagai luar zona. */
  zoneLimitMeters: number;
  /** Faktor luar zona dalam persen bulat, mis. 150 = 1,5×. Bukan desimal agar hitungannya eksak. */
  outOfZoneFactorPercent: number;
  roundingStep: number;
}

export type FareBand = 'MINIMUM' | 'STANDARD' | 'OUT_OF_ZONE';

export interface FareBreakdown {
  band: FareBand;
  distanceMeters: number;
  /** Km yang ditagih di atas km dasar (hanya pita STANDARD), selainnya null. */
  billableKm: number | null;
  /** Tarif sebelum pembulatan, dalam rupiah bulat (pecahan sen dibulatkan ke atas). */
  rawFare: number;
  fare: number;
  isOutOfZone: boolean;
}

/** Pembagian bilangan bulat yang membulatkan ke atas, tanpa pecahan desimal. */
function ceilDiv(numerator: number, denominator: number): number {
  return Math.ceil(numerator / denominator);
}

function assertValidConfig(config: TariffConfig): void {
  const { minFare, baseMeters, perKmFare, zoneLimitMeters, outOfZoneFactorPercent, roundingStep } =
    config;
  const nonNegative = [minFare, baseMeters, perKmFare];
  if (!nonNegative.every((value) => Number.isInteger(value) && value >= 0)) {
    throw new RangeError('minFare, baseMeters, dan perKmFare harus bilangan bulat ≥ 0');
  }
  if (!Number.isInteger(roundingStep) || roundingStep < 1) {
    throw new RangeError('roundingStep harus bilangan bulat ≥ 1');
  }
  if (!Number.isInteger(outOfZoneFactorPercent) || outOfZoneFactorPercent < 1) {
    throw new RangeError('outOfZoneFactorPercent harus bilangan bulat ≥ 1');
  }
  if (!Number.isInteger(zoneLimitMeters) || zoneLimitMeters < baseMeters) {
    throw new RangeError(
      'zoneLimitMeters harus bilangan bulat dan tidak boleh di bawah baseMeters',
    );
  }
}

/**
 * Menghitung tarif sesuai PRD bagian 6.3 (FR-TRF-03):
 *
 * - jarak ≤ baseMeters            → minFare
 * - baseMeters < jarak ≤ batas    → minFare + ceil(km di atas dasar) × perKmFare
 * - jarak > batas zona            → jarak(km) × perKmFare × faktor luar zona
 *
 * lalu dibulatkan ke atas ke kelipatan `roundingStep`. Aturan ini sengaja berupa fungsi murni
 * tanpa akses database: konfigurasinya dibaca dari pengaturan oleh pemanggil.
 *
 * Catatan bisnis: tarif melonjak di batas zona (mis. 10,0 km = Rp27.500 tetapi 10,1 km ≈
 * Rp38.000). Itu konsekuensi rumus PRD, bukan galat perhitungan.
 *
 * Semua hitungan memakai bilangan bulat (meter, rupiah, persen) agar tidak ada galat
 * pecahan desimal yang bisa menggeser pembulatan.
 *
 * @throws RangeError bila jarak bukan bilangan bulat ≥ 0, atau konfigurasi tidak konsisten.
 */
export function calculateFare(distanceMeters: number, config: TariffConfig): FareBreakdown {
  if (!Number.isInteger(distanceMeters) || distanceMeters < 0) {
    throw new RangeError('distanceMeters harus bilangan bulat ≥ 0');
  }
  assertValidConfig(config);

  if (distanceMeters > config.zoneLimitMeters) {
    const rawFare = ceilDiv(
      distanceMeters * config.perKmFare * config.outOfZoneFactorPercent,
      METERS_PER_KM * PERCENT_DIVISOR,
    );
    return build('OUT_OF_ZONE', distanceMeters, null, rawFare, config.roundingStep);
  }
  if (distanceMeters > config.baseMeters) {
    const billableKm = ceilDiv(distanceMeters - config.baseMeters, METERS_PER_KM);
    const rawFare = config.minFare + billableKm * config.perKmFare;
    return build('STANDARD', distanceMeters, billableKm, rawFare, config.roundingStep);
  }
  return build('MINIMUM', distanceMeters, null, config.minFare, config.roundingStep);
}

function build(
  band: FareBand,
  distanceMeters: number,
  billableKm: number | null,
  rawFare: number,
  roundingStep: number,
): FareBreakdown {
  return {
    band,
    distanceMeters,
    billableKm,
    rawFare,
    fare: ceilDiv(rawFare, roundingStep) * roundingStep,
    isOutOfZone: band === 'OUT_OF_ZONE',
  };
}
