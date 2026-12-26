import { BadGatewayException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { Env } from '../../config/env.schema';
import { buildMatrixUrl, parseMatrixResponse } from './maps';
import { RoutePoint, RoutingError, buildTableUrl, parseTableResponse } from './osrm';
import { ROUTING_TIMEOUT_MS } from './routing.constants';

const PUBLIC_DEMO_HOST = 'router.project-osrm.org';

const routingUnavailable = (): BadGatewayException =>
  new BadGatewayException({
    code: ERROR_CODES.ROUTING_UNAVAILABLE,
    message:
      'Layanan rute sedang tidak bisa dihubungi. Coba lagi nanti, atau isi jarak secara manual.',
  });

/**
 * Klien layanan routing: gateway peta sendiri (`maps`, ADR-0024) atau OSRM (`osrm`, cadangan).
 * Hanya koordinat patokan (tempat umum) yang dikirim keluar; tidak ada data customer. Penyebab
 * kegagalan dicatat di log, sedangkan klien hanya menerima pesan umum.
 */
@Injectable()
export class RoutingService implements OnModuleInit {
  private readonly logger = new Logger(RoutingService.name);
  private readonly provider: Env['ROUTING_PROVIDER'];
  private readonly baseUrl: string;
  private readonly isProduction: boolean;

  constructor(config: ConfigService<Env, true>) {
    this.provider = config.get('ROUTING_PROVIDER', { infer: true });
    this.baseUrl = config.get('ROUTING_BASE_URL', { infer: true });
    this.isProduction = config.get('NODE_ENV', { infer: true }) === 'production';
  }

  onModuleInit(): void {
    if (!this.isProduction || new URL(this.baseUrl).hostname !== PUBLIC_DEMO_HOST) return;
    this.logger.warn(
      this.provider === 'maps'
        ? 'ROUTING_PROVIDER=maps tetapi ROUTING_BASE_URL masih server demo OSRM; isi dengan alamat gateway peta (lihat runbook)'
        : 'ROUTING_BASE_URL masih server demo publik OSRM; pasang OSRM sendiri untuk production (lihat runbook)',
    );
  }

  /**
   * Alamat dasar gateway peta (tanpa garis miring akhir), atau `null` bila provider bukan `maps`.
   * Reverse geocode dan jarak otomatis untuk titik bebas hanya tersedia di gateway sendiri: OSRM
   * tidak punya geocode dan hanya profil mobil, sedangkan tarif kita untuk motor (ADR-0024).
   */
  gatewayUrl(): string | null {
    return this.provider === 'maps' ? this.baseUrl.replace(/\/+$/, '') : null;
  }

  /**
   * Matriks jarak rute (meter bulat) antar semua titik dalam satu permintaan. `matrix[i][j]`
   * adalah jarak dari titik i ke titik j, atau null bila tidak terhubung lewat jalan.
   * @throws BadGatewayException `ROUTING_UNAVAILABLE` bila layanan gagal atau responsnya rusak.
   */
  async distanceMatrix(points: RoutePoint[]): Promise<(number | null)[][]> {
    const url = this.buildUrl(points);
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(ROUTING_TIMEOUT_MS),
        headers: { accept: 'application/json' },
      });
      if (!response.ok) throw new RoutingError(`HTTP ${response.status}`);
      return this.parse(await response.json(), points.length);
    } catch (error) {
      this.logger.error(
        `Permintaan routing gagal: ${error instanceof Error ? `${error.name}: ${error.message}` : 'tidak diketahui'}`,
      );
      throw routingUnavailable();
    }
  }

  private buildUrl(points: RoutePoint[]): string {
    return this.provider === 'maps'
      ? buildMatrixUrl(this.baseUrl, points)
      : buildTableUrl(this.baseUrl, points);
  }

  private parse(body: unknown, expectedCount: number): (number | null)[][] {
    return this.provider === 'maps'
      ? parseMatrixResponse(body, expectedCount)
      : parseTableResponse(body, expectedCount);
  }
}
