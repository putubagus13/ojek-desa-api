import { BadGatewayException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { Env } from '../../config/env.schema';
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
 * Klien layanan routing (OSRM). Hanya koordinat patokan (tempat umum) yang dikirim keluar;
 * tidak ada data customer. Penyebab kegagalan dicatat di log, sedangkan klien hanya menerima
 * pesan umum.
 */
@Injectable()
export class RoutingService implements OnModuleInit {
  private readonly logger = new Logger(RoutingService.name);
  private readonly baseUrl: string;
  private readonly isProduction: boolean;

  constructor(config: ConfigService<Env, true>) {
    this.baseUrl = config.get('ROUTING_BASE_URL', { infer: true });
    this.isProduction = config.get('NODE_ENV', { infer: true }) === 'production';
  }

  onModuleInit(): void {
    if (this.isProduction && new URL(this.baseUrl).hostname === PUBLIC_DEMO_HOST) {
      this.logger.warn(
        'ROUTING_BASE_URL masih server demo publik OSRM; pasang OSRM sendiri untuk production (lihat runbook)',
      );
    }
  }

  /**
   * Matriks jarak rute (meter bulat) antar semua titik dalam satu permintaan. `matrix[i][j]`
   * adalah jarak dari titik i ke titik j, atau null bila tidak terhubung lewat jalan.
   * @throws BadGatewayException `ROUTING_UNAVAILABLE` bila layanan gagal atau responsnya rusak.
   */
  async distanceMatrix(points: RoutePoint[]): Promise<(number | null)[][]> {
    const url = buildTableUrl(this.baseUrl, points);
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(ROUTING_TIMEOUT_MS),
        headers: { accept: 'application/json' },
      });
      if (!response.ok) throw new RoutingError(`HTTP ${response.status}`);
      return parseTableResponse(await response.json(), points.length);
    } catch (error) {
      this.logger.error(
        `Permintaan routing gagal: ${error instanceof Error ? `${error.name}: ${error.message}` : 'tidak diketahui'}`,
      );
      throw routingUnavailable();
    }
  }
}
