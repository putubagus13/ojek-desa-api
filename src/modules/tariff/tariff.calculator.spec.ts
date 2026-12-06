import { TariffConfig, calculateFare, defaultKmFares } from './tariff.calculator';

/** Nilai awal: tabel per km yang meniru rumus PRD bagian 6.3. */
const PRD_CONFIG: TariffConfig = {
  kmFares: defaultKmFares(),
  beyondKmFare: 4_000,
  zoneLimitMeters: 10_000,
  roundingStep: 500,
};

const fareFor = (meters: number, config: TariffConfig = PRD_CONFIG): number =>
  calculateFare(meters, config).fare;

describe('defaultKmFares (nilai awal meniru rumus PRD)', () => {
  const fares = defaultKmFares();

  it('km 1–3 tarif minimum Rp10.000', () => {
    expect(fares.slice(0, 3)).toEqual([10_000, 10_000, 10_000]);
  });

  it('km 4–10 bertambah Rp2.500 per km sampai Rp27.500 di km ke-10', () => {
    expect(fares.slice(3, 10)).toEqual([12_500, 15_000, 17_500, 20_000, 22_500, 25_000, 27_500]);
  });

  it('km 11 ke atas: km × Rp2.500 × 1,5, dibulatkan ke atas ke kelipatan Rp500 (lonjakan PRD dipertahankan)', () => {
    expect(fares[10]).toBe(41_500); // 11 × 3.750 = 41.250
    expect(fares[14]).toBe(56_500); // 15 × 3.750 = 56.250
  });

  it('tidak pernah turun dan semuanya kelipatan Rp500', () => {
    fares.forEach((fare, i) => {
      expect(fare % 500).toBe(0);
      if (i > 0) expect(fare).toBeGreaterThanOrEqual(fares[i - 1] ?? 0);
    });
  });
});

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

describe('calculateFare: tiap kilometer punya tarif sendiri', () => {
  it('jarak 0 (asal = tujuan) memakai tarif km pertama', () => {
    expect(calculateFare(0, PRD_CONFIG)).toMatchObject({ billableKm: 1, fare: 10_000 });
  });

  it('tepat di batas km masih km itu; 1 meter lebihnya sudah km berikutnya', () => {
    expect(calculateFare(3_000, PRD_CONFIG)).toMatchObject({ billableKm: 3, fare: 10_000 });
    expect(calculateFare(3_001, PRD_CONFIG)).toMatchObject({ billableKm: 4, fare: 12_500 });
    expect(calculateFare(10_000, PRD_CONFIG)).toMatchObject({ billableKm: 10, fare: 27_500 });
    expect(calculateFare(10_001, PRD_CONFIG)).toMatchObject({ billableKm: 11, fare: 41_500 });
  });

  it('setiap km bisa diberi harga berbeda, tanpa pola pita tertentu', () => {
    const kmFares = [5_000, 9_000, 9_500, 14_000, 14_500, 22_000];
    const config: TariffConfig = { ...PRD_CONFIG, kmFares };

    kmFares.forEach((price, i) => {
      const km = i + 1;
      expect(fareFor(km * 1_000, config)).toBe(price);
      expect(fareFor(km * 1_000 - 500, config)).toBe(price); // pertengahan km ditagih km itu
    });
  });

  it('harga satu km bisa diubah tanpa memengaruhi km lain', () => {
    const changed = [...defaultKmFares()];
    changed[4] = 16_000; // hanya km ke-5

    expect(fareFor(5_000, { ...PRD_CONFIG, kmFares: changed })).toBe(16_000);
    expect(fareFor(4_000, { ...PRD_CONFIG, kmFares: changed })).toBe(12_500);
    expect(fareFor(6_000, { ...PRD_CONFIG, kmFares: changed })).toBe(17_500);
  });

  it('rincian menyebut sumber tarif dan km yang ditagih', () => {
    expect(calculateFare(8_000, PRD_CONFIG)).toEqual({
      distanceMeters: 8_000,
      billableKm: 8,
      source: 'TABLE',
      rawFare: 22_500,
      fare: 22_500,
      isOutOfZone: false,
    });
  });
});

describe('calculateFare: melewati ujung tabel', () => {
  const short: TariffConfig = {
    kmFares: [10_000, 12_000, 15_000],
    beyondKmFare: 4_000,
    zoneLimitMeters: 2_000,
    roundingStep: 500,
  };

  it('km terakhir tabel masih memakai harga tabel', () => {
    expect(calculateFare(3_000, short)).toMatchObject({ source: 'TABLE', fare: 15_000 });
  });

  it('di luar tabel: harga km terakhir + selisih km × tarif per km tambahan', () => {
    expect(calculateFare(3_001, short)).toMatchObject({
      source: 'BEYOND_TABLE',
      billableKm: 4,
      fare: 19_000,
    });
    expect(calculateFare(6_000, short)).toMatchObject({ billableKm: 6, fare: 27_000 });
  });

  it('jarak sangat jauh tidak overflow dan tetap bilangan bulat', () => {
    const { fare } = calculateFare(1_000_000, short);

    expect(fare).toBe(15_000 + 997 * 4_000);
    expect(Number.isSafeInteger(fare)).toBe(true);
  });
});

describe('calculateFare: penanda luar zona', () => {
  it('luar zona bila jarak melewati batas zona, tidak memengaruhi nilai tarif', () => {
    expect(calculateFare(10_000, PRD_CONFIG).isOutOfZone).toBe(false);
    expect(calculateFare(10_001, PRD_CONFIG).isOutOfZone).toBe(true);
  });

  it('batas zona mengikuti pengaturan', () => {
    expect(calculateFare(6_000, { ...PRD_CONFIG, zoneLimitMeters: 5_000 }).isOutOfZone).toBe(true);
  });
});

describe('calculateFare: pembulatan', () => {
  it('hasil dibulatkan ke atas ke kelipatan roundingStep (hanya relevan bila harga tabel tidak kelipatan)', () => {
    const config: TariffConfig = { ...PRD_CONFIG, kmFares: [10_300], roundingStep: 500 };

    expect(calculateFare(500, config)).toMatchObject({ rawFare: 10_300, fare: 10_500 });
  });

  it('roundingStep 1 berarti tanpa pembulatan', () => {
    expect(fareFor(500, { ...PRD_CONFIG, kmFares: [10_300], roundingStep: 1 })).toBe(10_300);
  });
});

describe('calculateFare: input tidak valid', () => {
  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('menolak jarak %p', (meters) => {
    expect(() => calculateFare(meters, PRD_CONFIG)).toThrow(RangeError);
  });

  it.each([
    ['tabel kosong', { kmFares: [] }],
    ['harga negatif', { kmFares: [10_000, -1] }],
    ['harga pecahan', { kmFares: [10_000, 12_500.5] }],
    ['roundingStep 0', { roundingStep: 0 }],
    ['beyondKmFare negatif', { beyondKmFare: -1 }],
    ['batas zona negatif', { zoneLimitMeters: -1 }],
  ])('menolak konfigurasi tidak valid: %s', (_label, override) => {
    expect(() => calculateFare(1_000, { ...PRD_CONFIG, ...override })).toThrow(RangeError);
  });
});
