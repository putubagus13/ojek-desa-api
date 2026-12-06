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

describe('SETTINGS (registry)', () => {
  it('semua nilai bawaan lolos skemanya sendiri dan konsisten satu sama lain', () => {
    for (const key of SETTING_KEYS) {
      expect(SETTINGS[key].schema.safeParse(SETTINGS[key].default).success).toBe(true);
    }
    expect(findSettingsProblems(defaults())).toEqual([]);
  });

  it('nilai bawaan tarif sama dengan PRD, dan talangan Rp2.000 dengan batas Rp100.000', () => {
    const values = defaults();

    expect(values['tariff.minFare']).toBe(10_000);
    expect(values['tariff.baseMeters']).toBe(3_000);
    expect(values['tariff.perKmFare']).toBe(2_500);
    expect(values['tariff.zoneLimitMeters']).toBe(10_000);
    expect(values['tariff.outOfZoneFactorPercent']).toBe(150);
    expect(values['tariff.roundingStep']).toBe(500);
    expect(values['tariff.talanganFee']).toBe(2_000);
    expect(values['tariff.talanganLimit']).toBe(100_000);
  });

  it('nilai bawaan non-tarif sama dengan PRD bagian 7.7', () => {
    const values = defaults();

    expect(values).toMatchObject({
      'dispatch.windowSec': 30,
      'dispatch.fastAssignSec': 10,
      'dispatch.scheduledWindowMin': 30,
      'dispatch.minReadyForOutOfZone': 2,
      'auth.elevationMinutes': 10,
      'alert.notHeadingMin': 5,
      'alert.noPickupMin': 20,
      'driver.idleCheckMin': 120,
      'driver.idleAnswerMin': 10,
      'service.openAt': '05:30',
      'service.closeAt': '21:00',
      'app.timezone': 'Asia/Jakarta',
    });
  });

  it('dispatch.mode tidak bisa diubah lewat pengaturan (milik S6, butuh Kunci Dispatch)', () => {
    expect(SETTING_KEYS).not.toContain('dispatch.mode');
  });
});

describe('settingsPatchSchema', () => {
  it('menerima sebagian key dan menolak key yang tidak dikenal', () => {
    expect(settingsPatchSchema.safeParse({ 'tariff.minFare': 12_000 }).success).toBe(true);
    expect(settingsPatchSchema.safeParse({ 'tariff.tidakAda': 1 }).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ 'dispatch.mode': 'MANUAL' }).success).toBe(false);
  });

  it.each([
    ['tariff.minFare', -1],
    ['tariff.minFare', 10.5],
    ['tariff.minFare', 'sepuluh ribu'],
    ['tariff.minFare', 1_000_000_000],
    ['tariff.outOfZoneFactorPercent', 99],
    ['tariff.roundingStep', 0],
    ['dispatch.windowSec', 2],
    ['service.openAt', '5:30'],
    ['service.openAt', '25:00'],
    ['app.timezone', 'Mars/Olympus'],
  ])('menolak %s = %p', (key, value) => {
    expect(settingsPatchSchema.safeParse({ [key]: value }).success).toBe(false);
  });

  it('menerima zona waktu IANA lain, mis. WITA', () => {
    expect(settingsPatchSchema.safeParse({ 'app.timezone': 'Asia/Makassar' }).success).toBe(true);
  });
});

describe('findSettingsProblems', () => {
  it('batas zona tidak boleh di bawah jarak dasar', () => {
    const problems = findSettingsProblems({
      ...defaults(),
      'tariff.baseMeters': 5_000,
      'tariff.zoneLimitMeters': 4_000,
    });

    expect(problems).toEqual([
      {
        key: 'tariff.zoneLimitMeters',
        message: expect.stringContaining('tariff.baseMeters') as string,
      },
    ]);
  });

  it('batas zona sama dengan jarak dasar masih boleh', () => {
    expect(
      findSettingsProblems({
        ...defaults(),
        'tariff.baseMeters': 4_000,
        'tariff.zoneLimitMeters': 4_000,
      }),
    ).toEqual([]);
  });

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
      'tariff.baseMeters': 9_000,
      'tariff.zoneLimitMeters': 1_000,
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

  it('memakai nilai tersimpan bila valid', () => {
    const { values, invalidKeys } = resolveValuesReport([{ key: 'tariff.minFare', value: 12_000 }]);

    expect(values['tariff.minFare']).toBe(12_000);
    expect(invalidKeys).toEqual([]);
  });

  it('nilai tersimpan yang rusak (diedit manual di DB) diganti nilai bawaan dan dilaporkan', () => {
    const { values, invalidKeys } = resolveValuesReport([
      { key: 'tariff.minFare', value: 'rusak' },
      { key: 'key.sudah.dihapus', value: 1 },
    ]);

    expect(values['tariff.minFare']).toBe(10_000);
    expect(invalidKeys).toEqual(['tariff.minFare']);
  });
});

describe('extractChanges (riwayat dari audit log)', () => {
  it('menghasilkan nilai lama → baru hanya untuk key yang benar-benar berubah', () => {
    const data = {
      body: { values: { 'tariff.minFare': 12_000, 'tariff.perKmFare': 2_500 } },
      before: { 'tariff.minFare': 10_000 },
    };

    expect(extractChanges(data)).toEqual([{ key: 'tariff.minFare', from: 10_000, to: 12_000 }]);
  });

  it('permintaan tanpa perubahan (tidak ada snapshot sebelum) menghasilkan daftar kosong', () => {
    expect(extractChanges({ body: { values: { 'tariff.minFare': 10_000 } } })).toEqual([]);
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
