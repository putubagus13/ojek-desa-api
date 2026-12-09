import { z } from 'zod';
import { RoutePoint, RoutingError, toMeterMatrix } from './osrm';
import { ROUTING_COORDINATE_DECIMALS, ROUTING_MODE } from './routing.constants';

/** Alasan dari gateway hanya untuk log; dipotong supaya respons aneh tidak membanjiri log. */
const REASON_MAX_LENGTH = 60;

/** Hanya field yang diandalkan API; `seconds`, `mode`, `sources`, `targets` sengaja diabaikan (kontrak `maps`). */
const matrixResponseSchema = z.object({
  ok: z.literal(true),
  meters: z.array(z.array(z.number().finite().nonnegative().nullable())),
});

/**
 * URL `/v1/matrix` gateway peta untuk seluruh titik sekaligus: satu permintaan menghasilkan matriks
 * jarak N×N yang berarah, selalu untuk motor (`ROUTING_MODE`). Berbeda dari OSRM, urutannya `lat,lng`.
 * Path tidak memuat tanggal data; versi data ada di `/v1/meta` gateway. `toFixed` menghindari notasi
 * ilmiah (mis. 4e-7).
 */
export function buildMatrixUrl(baseUrl: string, points: RoutePoint[]): string {
  const coordinates = points
    .map(
      (point) =>
        `${point.lat.toFixed(ROUTING_COORDINATE_DECIMALS)},${point.lng.toFixed(ROUTING_COORDINATE_DECIMALS)}`,
    )
    .join(';');
  return `${baseUrl.replace(/\/+$/, '')}/v1/matrix/${ROUTING_MODE}/${coordinates}`;
}

/** Gateway bisa menolak dengan `{ ok: false, reason }` walau HTTP 200; alasannya ikut ke log bila ada. */
function describeRejection(body: unknown): string {
  const reason =
    typeof body === 'object' && body !== null && 'reason' in body ? body.reason : undefined;
  return typeof reason === 'string'
    ? `Gateway peta menolak permintaan: ${reason.slice(0, REASON_MAX_LENGTH)}`
    : 'Respons routing tidak dikenali';
}

/**
 * Memvalidasi respons `/v1/matrix` dan mengubahnya menjadi matriks jarak meter bulat.
 * `ok` harus `true` (status HTTP 200 saja tidak cukup) dan `null` berarti pasangan itu tidak
 * terhubung lewat jalan.
 * @throws RoutingError bila respons tidak sesuai harapan.
 */
export function parseMatrixResponse(body: unknown, expectedCount: number): (number | null)[][] {
  const parsed = matrixResponseSchema.safeParse(body);
  if (!parsed.success) throw new RoutingError(describeRejection(body));

  return toMeterMatrix(parsed.data.meters, expectedCount);
}
