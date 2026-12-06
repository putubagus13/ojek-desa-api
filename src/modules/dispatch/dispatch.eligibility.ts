/**
 * Order luar zona hanya boleh dilayani bila driver yang tersisa cukup (PRD 7.4): setelah satu driver
 * berangkat, masih harus ada paling sedikit `minReady` driver READY untuk melayani order dalam zona.
 * `readyCount` = jumlah driver READY yang memenuhi syarat sebelum penetapan.
 */
export function outOfZoneAllowed(input: {
  isOutOfZone: boolean;
  readyCount: number;
  minReady: number;
}): boolean {
  if (!input.isOutOfZone) return true;
  return input.readyCount - 1 >= input.minReady;
}
