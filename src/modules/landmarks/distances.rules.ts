export interface DistanceWrite {
  fromId: string;
  toId: string;
  meters: number;
}

export interface DistancePlan {
  writes: DistanceWrite[];
  /** Pasangan yang dilewati karena dikoreksi manual (FR-MST-04). */
  skippedManual: number;
  /** Pasangan yang tidak terhubung lewat jalan menurut layanan routing. */
  unreachable: { fromId: string; toId: string }[];
}

export const pairKey = (fromId: string, toId: string): string => `${fromId}|${toId}`;

/**
 * Menentukan apa yang ditulis setelah layanan routing menghitung matriks jarak (FR-MST-03,
 * FR-MST-04). `matrix[i][j]` adalah jarak dari `landmarkIds[i]` ke `landmarkIds[j]`.
 * Pasangan manual tidak pernah ditimpa; jarak ke diri sendiri tidak disimpan. Berarah:
 * koreksi A→B tidak melindungi B→A.
 */
export function planDistanceUpdates(input: {
  landmarkIds: string[];
  matrix: (number | null)[][];
  manualKeys: ReadonlySet<string>;
}): DistancePlan {
  const { landmarkIds, matrix, manualKeys } = input;
  const plan: DistancePlan = { writes: [], skippedManual: 0, unreachable: [] };

  landmarkIds.forEach((fromId, i) => {
    landmarkIds.forEach((toId, j) => {
      if (i === j) return;
      if (manualKeys.has(pairKey(fromId, toId))) {
        plan.skippedManual += 1;
        return;
      }
      const meters = matrix[i]?.[j];
      if (meters === null || meters === undefined) plan.unreachable.push({ fromId, toId });
      else plan.writes.push({ fromId, toId, meters });
    });
  });
  return plan;
}

interface Located {
  id: string;
  lat: number;
  lng: number;
}

/**
 * Apakah dua cuplikan daftar patokan identik (id dan koordinat). Dipakai untuk mendeteksi bahwa
 * patokan diubah saat matriks jarak sedang dihitung, agar hasil yang basi tidak disimpan.
 */
export function sameLandmarks(a: Located[], b: Located[]): boolean {
  if (a.length !== b.length) return false;
  const byId = new Map(b.map((item) => [item.id, item]));
  return a.every((item) => {
    const other = byId.get(item.id);
    return other !== undefined && other.lat === item.lat && other.lng === item.lng;
  });
}
