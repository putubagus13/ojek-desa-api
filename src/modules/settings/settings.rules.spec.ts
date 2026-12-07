import { SETTINGS, SETTING_KEYS, SettingValues, settingsPatchSchema } from './settings.registry';
import {
  extractChanges,
  findSettingsProblems,
  resolveValues,
  resolveValuesReport,
} from './settings.rules';

function defaults(): SettingValues {
  return Object.fromEntries(
    SETTING_KEYS.map((key) => [key, SETTINGS[key].default]),
  ) as unknown as SettingValues;
}

const withFares = (kmFares: number[], extra: Partial<SettingValues> = {}): SettingValues => ({
  ...defaults(),
  'tariff.kmFares': kmFares,
  ...extra,
});

describe('SETTINGS (registry)', () => {
  it('semua nilai bawaan lolos skemanya sendiri dan konsisten satu sama lain', () => {
    for (const key of SETTING_KEYS) {
      expect(SETTINGS[key].schema.safeParse(SETTINGS[key].default).success).toBe(true);
    }
    expect(findSettingsProblems(defaults())).toEqual([]);
  });

  it('tabel tarif bawaan meniru PRD: km 1–3 Rp10.000, km 10 Rp27.500, km 15 Rp56.500', () => {
    const fares = defaults()['tariff.kmFares'];

    expect(fares.slice(0, 3)).toEqual([10_000, 10_000, 10_000]);
    expect(fares[9]).toBe(27_500);
    expect(fares[14]).toBe(56_500);
  });

  it('fee talangan bawaan Rp2.000 dan batas talangan Rp100.000', () => {
    const values = defaults();

    expect(values['tariff.talanganFee']).toBe(2_000);
    expect(values['tariff.talanganLimit']).toBe(100_000);
    expect(values['tariff.roundingStep']).toBe(500);
    expect(values['tariff.zoneLimitMeters']).toBe(10_000);
  });

  it('key tarif lama (pita tetap) sudah digantikan tabel per km', () => {
    for (const old of [
      'tariff.minFare',
      'tariff.baseMeters',
      'tariff.perKmFare',
      'tariff.outOfZoneFactorPercent',
    ]) {
      expect(SETTING_KEYS).not.toContain(old);
    }
  });

  it('nilai bawaan non-tarif sama dengan PRD bagian 7.7', () => {
    expect(defaults()).toMatchObject({
      'dispatch.windowSec': 30,
      'dispatch.fastAssignSec': 10,
      'dispatch.scheduledWindowMin': 30,
      'dispatch.scheduledLeadMin': 60,
      'dispatch.minReadyForOutOfZone': 2,
      'auth.elevationMinutes': 10,
      'alert.notHeadingMin': 5,
      'alert.noPickupMin': 20,
      'driver.idleCheckMin': 120,
      'driver.idleAnswerMin': 10,
      'service.openAt': '05:30',
      'service.closeAt': '21:00',
      'report.slowConfirmMin': 5,
      'app.timezone': 'Asia/Jakarta',
    });
  });

  it('dispatch.mode tidak bisa diubah lewat pengaturan (milik S6, butuh Kunci Dispatch)', () => {
    expect(SETTING_KEYS).not.toContain('dispatch.mode');
  });
});

describe('settingsPatchSchema', () => {
  it('menerima sebagian key dan menolak key yang tidak dikenal', () => {
    expect(settingsPatchSchema.safeParse({ 'tariff.beyondKmFare': 4_500 }).success).toBe(true);
    expect(settingsPatchSchema.safeParse({ 'tariff.tidakAda': 1 }).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ 'dispatch.mode': 'MANUAL' }).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ 'tariff.minFare': 10_000 }).success).toBe(false);
  });

  it.each([
    ['tariff.beyondKmFare', -1],
    ['tariff.beyondKmFare', 10.5],
    ['tariff.beyondKmFare', 'empat ribu'],
    ['tariff.beyondKmFare', 1_000_000_000],
    ['tariff.roundingStep', 0],
    ['tariff.kmFares', []],
    ['tariff.kmFares', 'tidak array'],
    ['tariff.kmFares', [10_000, -500]],
    ['tariff.kmFares', [10_000, 12_500.5]],
    ['tariff.kmFares', [10_000, 'x']],
    ['tariff.kmFares', Array.from({ length: 101 }, () => 10_000)],
    ['dispatch.windowSec', 2],
    ['service.openAt', '5:30'],
    ['service.openAt', '25:00'],
    ['app.timezone', 'Mars/Olympus'],
  ])('menolak %s = %p', (key, value) => {
    expect(settingsPatchSchema.safeParse({ [key]: value }).success).toBe(false);
  });

  it('menerima tabel dengan satu sampai 100 harga, dan zona waktu IANA lain (mis. WITA)', () => {
    const hundred = Array.from({ length: 100 }, (_, i) => 10_000 + i * 500);

    expect(settingsPatchSchema.safeParse({ 'tariff.kmFares': [10_000] }).success).toBe(true);
    expect(settingsPatchSchema.safeParse({ 'tariff.kmFares': hundred }).success).toBe(true);
    expect(settingsPatchSchema.safeParse({ 'app.timezone': 'Asia/Makassar' }).success).toBe(true);
  });
});

describe('findSettingsProblems: tabel tarif per km', () => {
  it('tabel yang naik atau datar masuk akal, termasuk harga sama di beberapa km', () => {
    expect(findSettingsProblems(withFares([10_000, 10_000, 12_500, 15_000]))).toEqual([]);
  });

  it('jarak lebih jauh tidak boleh lebih murah; km yang melanggar disebut', () => {
    const problems = findSettingsProblems(withFares([10_000, 12_500, 12_000, 15_000]));

    expect(problems).toEqual([
      {
        key: 'tariff.kmFares',
        message: expect.stringContaining('km ke-3 lebih murah dari km ke-2') as string,
      },
    ]);
  });

  it('semua harga harus kelipatan roundingStep; km pertama yang melanggar disebut', () => {
    const problems = findSettingsProblems(withFares([10_000, 12_000, 12_300]));

    expect(problems).toEqual([
      { key: 'tariff.kmFares', message: expect.stringContaining('km ke-3') as string },
    ]);
    expect(problems[0]?.message).toContain('500');
  });

  it('kelipatan mengikuti roundingStep yang berlaku, termasuk bila ikut diubah bersamaan', () => {
    expect(
      findSettingsProblems(withFares([10_000, 12_300], { 'tariff.roundingStep': 100 })),
    ).toEqual([]);
    expect(
      findSettingsProblems(withFares([10_000, 12_500], { 'tariff.roundingStep': 1_000 })),
    ).toHaveLength(1);
  });

  it('melaporkan pelanggaran urutan dan kelipatan sekaligus', () => {
    const problems = findSettingsProblems(withFares([10_000, 9_700]));

    expect(problems).toHaveLength(2);
  });
});

describe('findSettingsProblems: pengaturan lain', () => {
  it('penetapan cepat tidak boleh lebih lama dari jendela minat', () => {
    const problems = findSettingsProblems({
      ...defaults(),
      'dispatch.windowSec': 20,
      'dispatch.fastAssignSec': 30,
    });

    expect(problems.map((p) => p.key)).toEqual(['dispatch.fastAssignSec']);
  });

  it('jam buka harus sebelum jam tutup', () => {
    const problems = findSettingsProblems({
      ...defaults(),
      'service.openAt': '22:00',
      'service.closeAt': '21:00',
    });

    expect(problems.map((p) => p.key)).toEqual(['service.closeAt']);
  });

  it('melaporkan semua masalah sekaligus', () => {
    const problems = findSettingsProblems({
      ...defaults(),
      'tariff.kmFares': [12_000, 10_000],
      'service.openAt': '21:00',
      'service.closeAt': '21:00',
    });

    expect(problems).toHaveLength(2);
  });
});

describe('resolveValues', () => {
  it('memakai nilai bawaan untuk key yang belum diubah', () => {
    expect(resolveValues([])).toEqual(defaults());
  });

  it('memakai nilai tersimpan bila valid, termasuk tabel per km', () => {
    const { values, invalidKeys } = resolveValuesReport([
      { key: 'tariff.kmFares', value: [9_000, 11_000] },
      { key: 'tariff.beyondKmFare', value: 5_000 },
    ]);

    expect(values['tariff.kmFares']).toEqual([9_000, 11_000]);
    expect(values['tariff.beyondKmFare']).toBe(5_000);
    expect(invalidKeys).toEqual([]);
  });

  it('nilai tersimpan yang rusak (diedit manual di DB) diganti nilai bawaan dan dilaporkan', () => {
    const { values, invalidKeys } = resolveValuesReport([
      { key: 'tariff.kmFares', value: 'rusak' },
      { key: 'tariff.beyondKmFare', value: -1 },
      { key: 'key.sudah.dihapus', value: 1 },
    ]);

    expect(values['tariff.kmFares']).toEqual(defaults()['tariff.kmFares']);
    expect(invalidKeys).toEqual(['tariff.kmFares', 'tariff.beyondKmFare']);
  });

  it('baris dari versi lama (tariff.minFare, dst.) diabaikan tanpa error', () => {
    const { values, invalidKeys } = resolveValuesReport([{ key: 'tariff.minFare', value: 12_000 }]);

    expect(values).toEqual(defaults());
    expect(invalidKeys).toEqual([]);
  });
});

describe('extractChanges (riwayat dari audit log)', () => {
  it('menghasilkan nilai lama → baru hanya untuk key yang benar-benar berubah', () => {
    const data = {
      body: { values: { 'tariff.beyondKmFare': 4_500, 'tariff.roundingStep': 500 } },
      before: { 'tariff.beyondKmFare': 4_000 },
    };

    expect(extractChanges(data)).toEqual([{ key: 'tariff.beyondKmFare', from: 4_000, to: 4_500 }]);
  });

  it('perubahan tabel per km tercatat sebagai tabel lama → tabel baru', () => {
    const data = {
      body: { values: { 'tariff.kmFares': [10_000, 12_000] } },
      before: { 'tariff.kmFares': [10_000, 11_000] },
    };

    expect(extractChanges(data)).toEqual([
      { key: 'tariff.kmFares', from: [10_000, 11_000], to: [10_000, 12_000] },
    ]);
  });

  it('permintaan tanpa perubahan (tidak ada snapshot sebelum) menghasilkan daftar kosong', () => {
    expect(extractChanges({ body: { values: { 'tariff.beyondKmFare': 4_000 } } })).toEqual([]);
  });

  it.each([null, undefined, 'teks', 42, [], { body: 'x' }, { body: { values: null }, before: {} }])(
    'data audit yang tidak berbentuk dikenali (%p) tidak membuat error',
    (data) => {
      expect(extractChanges(data)).toEqual([]);
    },
  );

  it('mengabaikan key yang bukan pengaturan', () => {
    const data = { body: { values: { sembarang: 1 } }, before: { sembarang: 0 } };

    expect(extractChanges(data)).toEqual([]);
  });
});
