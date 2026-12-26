import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { LatLng } from '../../common/utils/coordinates';
import { RoutingService } from '../routing/routing.service';
import { ROUTING_COORDINATE_DECIMALS } from '../routing/routing.constants';
import { formatGeocodeText } from './geocode-text';
import { GEOCODE_TIMEOUT_MS } from './locations.constants';

/** Hanya field yang diandalkan; sisanya dari gateway (bergaya Photon) sengaja diabaikan. */
const reverseResponseSchema = z.object({
  features: z.array(
    z.object({
      properties: z.object({
        name: z.string().optional(),
        city: z.string().optional(),
        county: z.string().optional(),
      }),
    }),
  ),
});

/**
 * Reverse geocode lewat gateway peta sendiri (`/v1/geocode/reverse`). Koordinat dan URL permintaan
 * adalah lokasi customer, jadi tidak pernah masuk log: kegagalan hanya dicatat jenisnya.
 */
@Injectable()
export class GeocodeService {
  private readonly logger = new Logger(GeocodeService.name);

  constructor(private readonly routing: RoutingService) {}

  /**
   * Teks alamat untuk sebuah titik. Tidak pernah melempar: gateway mati, respons rusak, atau titik
   * tanpa data semuanya menghasilkan `null`, karena koordinatnya tetap berguna tanpa teks.
   * @returns teks alamat, atau `null` (termasuk bila provider routing bukan `maps`).
   */
  async reverse(point: LatLng): Promise<string | null> {
    const gateway = this.routing.gatewayUrl();
    if (gateway === null) return null;
    try {
      const response = await fetch(this.buildUrl(gateway, point), {
        signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS),
        headers: { accept: 'application/json' },
      });
      if (!response.ok) return this.fail(`HTTP ${response.status}`);
      const parsed = reverseResponseSchema.safeParse(await response.json());
      if (!parsed.success) return this.fail('respons tidak dikenali');
      return formatGeocodeText(parsed.data.features[0]?.properties);
    } catch (error) {
      return this.fail(error instanceof Error ? error.name : 'tidak diketahui');
    }
  }

  /** Parameter bujur gateway bernama `lon` (bukan `lng`; `lng` ditolak 400). */
  private buildUrl(gateway: string, point: LatLng): string {
    const query = new URLSearchParams({
      lat: point.lat.toFixed(ROUTING_COORDINATE_DECIMALS),
      lon: point.lng.toFixed(ROUTING_COORDINATE_DECIMALS),
      lang: 'id',
      limit: '1',
    });
    return `${gateway}/v1/geocode/reverse?${query.toString()}`;
  }

  private fail(reason: string): null {
    this.logger.warn(`Reverse geocode gagal: ${reason}`);
    return null;
  }
}
