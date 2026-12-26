/**
 * Koordinat titik bebas harus berpasangan: dua-duanya ada (titik berpin) atau dua-duanya tidak ada.
 * Setengah pasangan tidak bisa menunjuk lokasi, dan database menolaknya lewat CHECK.
 * Angka 0 dianggap ada, bukan kosong.
 */
export function hasPairedCoordinates(point: { lat?: number; lng?: number }): boolean {
  return (point.lat === undefined) === (point.lng === undefined);
}
