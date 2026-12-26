import { MAP_LINK_MAX_REDIRECTS, MAP_LINK_TIMEOUT_MS } from './locations.constants';
import { parseMapLink } from './map-link.parser';

const REDIRECT_STATUS_MIN = 300;
const REDIRECT_STATUS_MAX = 399;

/**
 * Satu lompatan: tujuan redirect sebagai URL mutlak `https`, atau `null` bila respons bukan redirect
 * yang sah. Hanya header `Location` yang dibaca; body dibuang tanpa dibaca supaya server tidak
 * memproses isi halaman dari pihak luar.
 */
async function nextLocation(current: string, fetchFn: typeof fetch): Promise<string | null> {
  const response = await fetchFn(current, {
    redirect: 'manual',
    signal: AbortSignal.timeout(MAP_LINK_TIMEOUT_MS),
  });
  void response.body?.cancel().catch(() => undefined);
  const location = response.headers.get('location');
  const isRedirect =
    response.status >= REDIRECT_STATUS_MIN && response.status <= REDIRECT_STATUS_MAX;
  if (!isRedirect || !location) return null;
  const next = new URL(location, current);
  return next.protocol === 'https:' ? next.href : null;
}

/**
 * Mengikuti link pendek Google (`maps.app.goo.gl`, `goo.gl`) sampai ke link penuh yang berisi
 * koordinat. Server hanya boleh menghubungi host di allowlist: URL awal harus link pendek, dan
 * tiap `Location` diperiksa `parseMapLink` **sebelum** dihubungi, sehingga alamat internal atau
 * halaman persetujuan Google tidak pernah dipanggil (cegah SSRF). Maksimal `MAP_LINK_MAX_REDIRECTS`
 * lompatan; kegagalan apa pun (jaringan, waktu habis, redirect aneh) menghasilkan `null`.
 * @returns URL link penuh yang berisi koordinat, atau `null`.
 */
export async function followShortLink(
  url: string,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  try {
    let current = url;
    if (parseMapLink(current).kind !== 'short') return null;
    for (let hop = 0; hop < MAP_LINK_MAX_REDIRECTS; hop += 1) {
      const next = await nextLocation(current, fetchFn);
      if (next === null) return null;
      const parsed = parseMapLink(next);
      if (parsed.kind === 'coordinates') return next;
      if (parsed.kind === 'invalid') return null;
      current = parsed.url;
    }
    return null;
  } catch {
    return null;
  }
}
