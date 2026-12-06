import { TariffConfig, calculateFare } from './tariff.calculator';

/** Nilai awal dari PRD bagian 6.3. */
const PRD_CONFIG: TariffConfig = {
  minFare: 10_000,
  baseMeters: 3_000,
  perKmFare: 2_500,
  zoneLimitMeters: 10_000,
  outOfZoneFactorPercent: 150,
  roundingStep: 500,
};

const fareFor = (meters: number, config = PRD_CONFIG): number => calculateFare(meters, config).fare;

describe('calculateFare: contoh wajib dari PRD', () => {
  it.each([
    [2_000, 10_000],
    [5_000, 15_000],
    [8_000, 22_500],
    [10_000, 27_500],
    [15_000, 56_500],
  ])('%i m → Rp%i', (meters, expected) => {
    expect(fareFor(meters)).toBe(expected);
  });
});

describe('calculateFare: pita tarif dan batasnya', () => {
  it('jarak 0 (asal = tujuan) tetap kena tarif minimum', () => {
    expect(calculateFare(0, PRD_CONFIG)).toMatchObject({ band: 'MINIMUM', fare: 10_000 });
  });

  it('tepat di km dasar masih tarif minimum, 1 meter lebihnya sudah dihitung per km (dibulatkan ke atas)', () => {
    expect(calculateFare(3_000, PRD_CONFIG)).toMatchObject({ band: 'MINIMUM', fare: 10_000 });
    expect(calculateFare(3_001, PRD_CONFIG)).toMatchObject({
      band: 'STANDARD',
      billableKm: 1,
      fare: 12_500,
    });
  });

  it('kilometer yang ditagih dibulatkan ke atas per km penuh', () => {
    expect(calculateFare(4_000, PRD_CONFIG).billableKm).toBe(1);
    expect(calculateFare(4_001, PRD_CONFIG).billableKm).toBe(2);
    expect(calculateFare(9_999, PRD_CONFIG).billableKm).toBe(7);
  });

  it('tepat di batas zona masih STANDARD dan tidak luar zona', () => {
    expect(calculateFare(10_000, PRD_CONFIG)).toMatchObject({
      band: 'STANDARD',
      isOutOfZone: false,
      fare: 27_500,
    });
  });

  it('1 meter melewati batas zona → OUT_OF_ZONE dengan faktor 1,5 (ada lonjakan yang disengaja PRD)', () => {
    // 10.001 m × 2.500/km × 1,5 = 37.503,75 → dibulatkan ke atas ke kelipatan 500
    expect(calculateFare(10_001, PRD_CONFIG)).toMatchObject({
      band: 'OUT_OF_ZONE',
      isOutOfZone: true,
      rawFare: 37_504,
      fare: 38_000,
    });
  });

  it('di luar zona dihitung per meter (tanpa dibulatkan per km), lalu dibulatkan ke kelipatan', () => {
    // 15.001 m → 56.253,75 → 56.500 ; 14.000 m → 52.500 (sudah kelipatan 500)
    expect(calculateFare(15_001, PRD_CONFIG)).toMatchObject({ rawFare: 56_254, fare: 56_500 });
    expect(calculateFare(14_000, PRD_CONFIG)).toMatchObject({ rawFare: 52_500, fare: 52_500 });
  });

  it('jarak sangat jauh tidak overflow dan tetap bilangan bulat', () => {
    const { fare } = calculateFare(1_000_000, PRD_CONFIG);

    expect(fare).toBe(3_750_000);
    expect(Number.isSafeInteger(fare)).toBe(true);
  });
});

describe('calculateFare: pembulatan dan konfigurasi', () => {
  it('hasil selalu kelipatan roundingStep dan tidak pernah di bawah tarif mentah', () => {
    for (let meters = 0; meters <= 20_000; meters += 137) {
      const { fare, rawFare } = calculateFare(meters, PRD_CONFIG);

      expect(fare % 500).toBe(0);
      expect(fare).toBeGreaterThanOrEqual(rawFare);
      expect(fare - rawFare).toBeLessThan(500);
    }
  });

  it('tarif tidak pernah turun saat jarak bertambah di dalam zona (monoton)', () => {
    let previous = 0;
    for (let meters = 0; meters <= 10_000; meters += 50) {
      const { fare } = calculateFare(meters, PRD_CONFIG);

      expect(fare).toBeGreaterThanOrEqual(previous);
      previous = fare;
    }
  });

  it('roundingStep 1 berarti tanpa pembulatan', () => {
    expect(fareFor(15_001, { ...PRD_CONFIG, roundingStep: 1 })).toBe(56_254);
  });

  it('mengikuti konfigurasi kustom dari pengaturan', () => {
    const config: TariffConfig = {
      minFare: 8_000,
      baseMeters: 2_000,
      perKmFare: 3_000,
      zoneLimitMeters: 6_000,
      outOfZoneFactorPercent: 200,
      roundingStep: 1_000,
    };

    expect(fareFor(1_500, config)).toBe(8_000);
    expect(fareFor(5_000, config)).toBe(17_000); // 8.000 + 3 km × 3.000
    expect(fareFor(7_000, config)).toBe(42_000); // 7 km × 3.000 × 2
  });

  it('minFare yang bukan kelipatan roundingStep ikut dibulatkan ke atas', () => {
    expect(fareFor(1_000, { ...PRD_CONFIG, minFare: 9_800 })).toBe(10_000);
  });

  it('mengembalikan rincian yang cukup untuk dijelaskan ke customer', () => {
    expect(calculateFare(8_000, PRD_CONFIG)).toEqual({
      band: 'STANDARD',
      distanceMeters: 8_000,
      billableKm: 5,
      rawFare: 22_500,
      fare: 22_500,
      isOutOfZone: false,
    });
  });
});

describe('calculateFare: input tidak valid', () => {
  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('menolak jarak %p', (meters) => {
    expect(() => calculateFare(meters, PRD_CONFIG)).toThrow(RangeError);
  });

  it('menolak konfigurasi yang tidak konsisten (batas zona di bawah km dasar)', () => {
    expect(() => calculateFare(1_000, { ...PRD_CONFIG, zoneLimitMeters: 2_000 })).toThrow(
      /zoneLimitMeters/,
    );
  });

  it.each([{ roundingStep: 0 }, { outOfZoneFactorPercent: 0 }, { perKmFare: -1 }])(
    'menolak konfigurasi tidak valid %j',
    (override) => {
      expect(() => calculateFare(1_000, { ...PRD_CONFIG, ...override })).toThrow(RangeError);
    },
  );
});
