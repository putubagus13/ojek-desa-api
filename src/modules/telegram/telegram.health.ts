import { Injectable } from '@nestjs/common';
import { HealthIndicatorResult, HealthIndicatorService } from '@nestjs/terminus';
import { TelegramService } from './telegram.service';

/**
 * Status bot untuk monitor uptime (NFR-07). Sengaja selalu `up`: bot bermasalah tidak berarti API mati,
 * jadi tidak boleh membuat `/health` gagal (dan menjatuhkan instance di load balancer). Keadaannya
 * terbaca dari field `bot`: `healthy`, `degraded`, atau `disabled`.
 */
@Injectable()
export class TelegramHealthIndicator {
  constructor(
    private readonly indicatorService: HealthIndicatorService,
    private readonly telegram: TelegramService,
  ) {}

  isHealthy(key: string): HealthIndicatorResult {
    return this.indicatorService.check(key).up({ bot: this.telegram.health() });
  }
}
