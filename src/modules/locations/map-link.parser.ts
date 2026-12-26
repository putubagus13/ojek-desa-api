import { LatLng, isValidCoordinate } from '../../common/utils/coordinates';
import { MAP_LINK_HOSTS, MAP_LINK_SHORT_HOSTS } from './locations.constants';

/** Hasil membaca link: koordinat langsung, link pendek yang perlu diikuti, atau bukan link peta. */
export type MapLinkParse =
  { kind: 'coordinates'; point: LatLng } | { kind: 'short'; url: string } | { kind: 'invalid' };

const INVALID: MapLinkParse = { kind: 'invalid' };
/** Parameter query Google Maps yang bisa berisi `lat,lng` (bagikan lokasi, Maps URLs API, `ll`). */
const COORDINATE_PARAMS = ['q', 'query', 'll'] as const;

const NUMBER = '(-?\\d+(?:\\.\\d+)?)';
const PAIR = new RegExp(`^\\s*${NUMBER}\\s*,\\s*${NUMBER}\\s*$`);
/** Pin tempat pada path `data=…`; lebih tepat daripada titik tengah layar. */
const PIN = new RegExp(`!3d${NUMBER}!4d${NUMBER}`);
const VIEWPORT = new RegExp(`@${NUMBER},${NUMBER}`);

function toPoint(lat: string | undefined, lng: string | undefined): LatLng | null {
  if (lat === undefined || lng === undefined) return null;
  const point = { lat: Number(lat), lng: Number(lng) };
  return isValidCoordinate(point) ? point : null;
}

function matchPoint(text: string, pattern: RegExp): LatLng | null {
  const match = pattern.exec(text);
  return toPoint(match?.[1], match?.[2]);
}

function pointFromParams(url: URL): LatLng | null {
  for (const name of COORDINATE_PARAMS) {
    const point = matchPoint(url.searchParams.get(name) ?? '', PAIR);
    if (point) return point;
  }
  return null;
}

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw.trim());
  } catch {
    return null;
  }
}

/**
 * Membaca link Google Maps tanpa jaringan. Urutan percobaan: pin `!3d…!4d…`, parameter `q`/`query`/`ll`,
 * lalu titik tengah layar `@lat,lng`. Link pendek hanya dikenali (host dan https), tidak dibuka di sini.
 * Host di luar allowlist, skema selain http(s), dan koordinat tidak sah (termasuk 0,0) menghasilkan `invalid`.
 */
export function parseMapLink(raw: string): MapLinkParse {
  const url = parseUrl(raw);
  if (!url || !MAP_LINK_HOSTS.has(url.hostname)) return INVALID;
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return INVALID;
  if (MAP_LINK_SHORT_HOSTS.has(url.hostname)) {
    return url.protocol === 'https:' ? { kind: 'short', url: url.href } : INVALID;
  }
  const point =
    matchPoint(url.pathname, PIN) ?? pointFromParams(url) ?? matchPoint(url.pathname, VIEWPORT);
  return point ? { kind: 'coordinates', point } : INVALID;
}
