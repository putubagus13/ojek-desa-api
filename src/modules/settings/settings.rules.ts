import {
  SETTINGS,
  SETTING_KEYS,
  SettingKey,
  SettingValues,
  isSettingKey,
} from './settings.registry';

export interface SettingsProblem {
  key: SettingKey;
  message: string;
}

export interface SettingChange {
  key: SettingKey;
  from: unknown;
  to: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Pemeriksaan antar-key yang tidak bisa dilakukan skema satu key. Dijalankan terhadap nilai
 * hasil penggabungan (nilai sekarang + perubahan), sehingga mengubah satu key pun tetap
 * dicek terhadap key lain yang tidak ikut dikirim.
 */
export function findSettingsProblems(values: SettingValues): SettingsProblem[] {
  const problems: SettingsProblem[] = [...findKmFareProblems(values)];
  if (values['dispatch.fastAssignSec'] > values['dispatch.windowSec']) {
    problems.push({
      key: 'dispatch.fastAssignSec',
      message: 'tidak boleh lebih lama dari dispatch.windowSec',
    });
  }
  // "HH:mm" 24 jam berurutan secara leksikografis, jadi perbandingan teks sudah benar.
  if (values['service.openAt'] >= values['service.closeAt']) {
    problems.push({
      key: 'service.closeAt',
      message: 'harus lebih akhir dari service.openAt (jam layanan dalam satu hari)',
    });
  }
  return problems;
}

/**
 * Tabel tarif per km harus masuk akal: jarak yang lebih jauh tidak boleh lebih murah, dan semua harga
 * kelipatan `tariff.roundingStep` agar harga yang diketik OWNER persis yang dibayar customer
 * (tidak diam-diam dibulatkan). Hanya masalah pertama tiap jenis yang dilaporkan, dengan nomor km-nya.
 */
function findKmFareProblems(values: SettingValues): SettingsProblem[] {
  const fares = values['tariff.kmFares'];
  const step = values['tariff.roundingStep'];
  const problems: SettingsProblem[] = [];

  const decreasingAt = fares.findIndex((fare, i) => i > 0 && fare < (fares[i - 1] ?? 0));
  if (decreasingAt >= 0) {
    problems.push({
      key: 'tariff.kmFares',
      message: `harga km ke-${decreasingAt + 1} lebih murah dari km ke-${decreasingAt}; jarak lebih jauh tidak boleh lebih murah`,
    });
  }
  const offStepAt = fares.findIndex((fare) => fare % step !== 0);
  if (offStepAt >= 0) {
    problems.push({
      key: 'tariff.kmFares',
      message: `harga km ke-${offStepAt + 1} harus kelipatan tariff.roundingStep (${step})`,
    });
  }
  return problems;
}

/**
 * Menggabungkan baris tersimpan dengan nilai bawaan. Nilai tersimpan yang tidak lolos skema
 * (mis. diedit langsung di database) tidak boleh merusak aplikasi: dipakai nilai bawaan dan
 * key-nya dilaporkan agar bisa dicatat di log. Key yang sudah tidak dikenal diabaikan.
 */
export function resolveValuesReport(rows: { key: string; value: unknown }[]): {
  values: SettingValues;
  invalidKeys: SettingKey[];
} {
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  const values: Record<string, unknown> = {};
  const invalidKeys: SettingKey[] = [];

  for (const key of SETTING_KEYS) {
    if (!stored.has(key)) {
      values[key] = SETTINGS[key].default;
      continue;
    }
    const parsed = SETTINGS[key].schema.safeParse(stored.get(key));
    if (!parsed.success) invalidKeys.push(key);
    values[key] = parsed.success ? parsed.data : SETTINGS[key].default;
  }
  return { values: values as unknown as SettingValues, invalidKeys };
}

export function resolveValues(rows: { key: string; value: unknown }[]): SettingValues {
  return resolveValuesReport(rows).values;
}

/**
 * Membaca perubahan dari data audit `settings.update`. Layanan menyimpan di `before` hanya key
 * yang benar-benar berubah (nilai lamanya), dan `body.values` berisi nilai yang dikirim; jadi
 * perubahan = key yang ada di `before`. Bentuk data yang tidak dikenali menghasilkan daftar kosong.
 */
export function extractChanges(data: unknown): SettingChange[] {
  if (!isRecord(data) || !isRecord(data.body) || !isRecord(data.before)) return [];
  const sent = data.body.values;
  if (!isRecord(sent)) return [];

  return Object.keys(data.before)
    .filter((key): key is SettingKey => isSettingKey(key) && key in sent)
    .map((key) => ({ key, from: (data.before as Record<string, unknown>)[key], to: sent[key] }));
}
