import { BadRequestException, Injectable } from '@nestjs/common';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { LatLng } from '../../common/utils/coordinates';
import { MapLinkResult } from './dto/locations.dto';
import { GeocodeService } from './geocode.service';
import { followShortLink } from './map-link.redirects';
import { parseMapLink } from './map-link.parser';

const invalidMapLink = (): BadRequestException =>
  new BadRequestException({
    code: ERROR_CODES.MAP_LINK_INVALID,
    message: 'Link peta tidak dikenali atau tidak berisi koordinat. Isi alamat secara manual.',
  });

/**
 * Membaca link peta dari WhatsApp menjadi koordinat dan teks alamat untuk isian titik bebas.
 * Link, koordinat, dan hasilnya tidak pernah dicatat (lokasi customer).
 */
@Injectable()
export class LocationsService {
  constructor(private readonly geocode: GeocodeService) {}

  /**
   * Koordinat dari link (penuh atau pendek), lalu teks alamat dari gateway peta sendiri.
   * `text` bernilai `null` bila alamat tidak ditemukan atau gateway gagal; koordinat tetap dipakai.
   * @throws BadRequestException `MAP_LINK_INVALID` bila link bukan link peta yang dikenal atau tanpa koordinat.
   */
  async resolveMapLink(url: string): Promise<MapLinkResult> {
    const point = await this.coordinatesOf(url);
    if (!point) throw invalidMapLink();
    return { lat: point.lat, lng: point.lng, text: await this.geocode.reverse(point) };
  }

  private async coordinatesOf(url: string): Promise<LatLng | null> {
    const parsed = parseMapLink(url);
    if (parsed.kind === 'coordinates') return parsed.point;
    if (parsed.kind === 'invalid') return null;
    const full = await followShortLink(parsed.url);
    const resolved = full === null ? null : parseMapLink(full);
    return resolved?.kind === 'coordinates' ? resolved.point : null;
  }
}
