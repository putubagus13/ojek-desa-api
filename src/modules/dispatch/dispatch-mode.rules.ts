export const DISPATCH_MODES = ['AUTO', 'MANUAL'] as const;
export type DispatchModeValue = (typeof DISPATCH_MODES)[number];

/** Mode bawaan (FR-DSP-01). */
export const DEFAULT_DISPATCH_MODE: DispatchModeValue = 'AUTO';

/** Kunci baris di `AppSetting`. Sengaja tidak masuk registri pengaturan: mengubahnya butuh Kunci Dispatch. */
export const DISPATCH_MODE_KEY = 'dispatch.mode';

/**
 * Membaca nilai tersimpan. Nilai yang rusak (mis. diedit langsung di database) tidak boleh merusak aplikasi,
 * jadi kembali ke `AUTO`; sama seperti perlakuan pengaturan lain.
 */
export function parseStoredMode(value: unknown): DispatchModeValue {
  return DISPATCH_MODES.find((mode) => mode === value) ?? DEFAULT_DISPATCH_MODE;
}
