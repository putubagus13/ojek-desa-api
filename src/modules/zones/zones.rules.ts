export interface NormalizedNeighbors {
  ids: string[];
  /** true bila zona memasukkan dirinya sendiri; pemanggil menolaknya dengan pesan yang jelas. */
  includesSelf: boolean;
}

/** Membuang duplikat (urutan kemunculan pertama dipertahankan) dan mendeteksi tetangga diri sendiri. */
export function normalizeNeighborIds(zoneId: string, neighborIds: string[]): NormalizedNeighbors {
  const ids = [...new Set(neighborIds)];
  return { ids, includesSelf: ids.includes(zoneId) };
}

/**
 * Relasi tetangga selalu dua arah: bila A berbatasan dengan B maka B berbatasan dengan A.
 * Algoritma dispatch (`zoneNeighbors`) membaca satu arah saja, jadi simetri dijamin saat menulis.
 */
export function buildNeighborRows(
  zoneId: string,
  neighborIds: string[],
): { zoneId: string; neighborId: string }[] {
  return neighborIds.flatMap((neighborId) => [
    { zoneId, neighborId },
    { zoneId: neighborId, neighborId: zoneId },
  ]);
}
