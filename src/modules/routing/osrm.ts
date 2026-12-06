import { z } from 'zod';

export interface RoutePoint {
  lat: number;
  lng: number;
}

/** Respons layanan routing tidak bisa dipakai (rusak, kode galat, atau bentuknya tak sesuai). */
export class RoutingError extends Error {}

const COORDINATE_DECIMALS = 6;

const tableResponseSchema = z.object({
  code: z.literal('Ok'),
  distances: z.array(z.array(z.number().finite().nonnegative().nullable())),
});

/**
 * URL Table API OSRM untuk seluruh titik sekaligus: satu permintaan menghasilkan matriks jarak
 * N×N. OSRM memakai urutan `lng,lat` (kebalikan dari kebiasaan `lat,lng`). `toFixed` menghindari
 * notasi ilmiah (mis. 4e-7) yang tidak dipahami OSRM.
 */
export function buildTableUrl(baseUrl: string, points: RoutePoint[]): string {
  const coordinates = points
    .map(
      (point) =>
        `${point.lng.toFixed(COORDINATE_DECIMALS)},${point.lat.toFixed(COORDINATE_DECIMALS)}`,
    )
    .join(';');
  return `${baseUrl.replace(/\/+$/, '')}/table/v1/driving/${coordinates}?annotations=distance`;
}

/**
 * Memvalidasi respons Table API dan mengubahnya menjadi matriks jarak meter bulat.
 * `null` berarti pasangan titik itu tidak terhubung lewat jalan.
 * @throws RoutingError bila respons tidak sesuai harapan.
 */
export function parseTableResponse(body: unknown, expectedCount: number): (number | null)[][] {
  const parsed = tableResponseSchema.safeParse(body);
  if (!parsed.success) throw new RoutingError('Respons routing tidak dikenali');

  const { distances } = parsed.data;
  const squareOfExpectedSize =
    distances.length === expectedCount && distances.every((row) => row.length === expectedCount);
  if (!squareOfExpectedSize) throw new RoutingError('Ukuran matriks jarak tidak sesuai');

  return distances.map((row) => row.map((meters) => (meters === null ? null : Math.round(meters))));
}
