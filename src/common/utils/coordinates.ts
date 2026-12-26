/** Titik di bumi dalam derajat desimal (WGS84). */
export interface LatLng {
  lat: number;
  lng: number;
}

export const MAX_LATITUDE = 90;
export const MAX_LONGITUDE = 180;

/**
 * Titik yang masuk akal sebagai lokasi customer: angka terbatas dalam rentang bumi. Titik 0,0
 * ditolak karena hampir pasti kegagalan GPS (sering muncul saat lokasi perangkat tidak didapat),
 * bukan tempat yang dimaksud customer; menerimanya berarti driver diarahkan ke tengah laut.
 */
export function isValidCoordinate({ lat, lng }: LatLng): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (Math.abs(lat) > MAX_LATITUDE || Math.abs(lng) > MAX_LONGITUDE) return false;
  return lat !== 0 || lng !== 0;
}
