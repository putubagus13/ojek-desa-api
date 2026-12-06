import { Controller, Get } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { HealthCheck, HealthCheckResult, HealthCheckService } from '@nestjs/terminus';
import { HEALTH_PATH } from '../../common/constants/app.constants';
import { Public } from '../../common/decorators/public.decorator';
import { SkipEnvelope } from '../../common/decorators/skip-envelope.decorator';
import { TelegramHealthIndicator } from '../telegram/telegram.health';
import { PrismaHealthIndicator } from './prisma.health';
import { RedisHealthIndicator } from './redis.health';

/**
 * Endpoint publik: dipanggil monitor uptime dan load balancer yang tidak punya kredensial.
 * Responsnya sengaja hanya status per dependensi, tanpa detail internal.
 * Formatnya mengikuti Terminus, jadi tidak dibungkus `{ data }`.
 */
@Public()
@SkipEnvelope()
@ApiTags('health')
@Controller(HEALTH_PATH)
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly database: PrismaHealthIndicator,
    private readonly telegram: TelegramHealthIndicator,
    private readonly redis: RedisHealthIndicator,
  ) {}

  @Get()
  @HealthCheck()
  @ApiOperation({
    summary: 'Cek kesehatan layanan',
    description:
      'Mengecek database dan Redis (503 bila mati) serta keadaan bot Telegram (informatif).',
  })
  @ApiOkResponse({
    description: 'Semua dependensi sehat',
    schema: {
      example: {
        status: 'ok',
        info: { database: { status: 'up' } },
        error: {},
        details: { database: { status: 'up' } },
      },
    },
  })
  @ApiServiceUnavailableResponse({
    description: 'Ada dependensi yang tidak sehat',
    schema: {
      example: {
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Layanan sedang tidak tersedia',
          details: { database: { status: 'down' } },
        },
      },
    },
  })
  check(): Promise<HealthCheckResult> {
    return this.health.check([
      () => this.database.isHealthy('database'),
      () => this.redis.isHealthy('redis'),
      () => this.telegram.isHealthy('telegram'),
    ]);
  }
}
