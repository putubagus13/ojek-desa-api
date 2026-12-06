import { Injectable, Logger } from '@nestjs/common';
import { HealthIndicatorResult, HealthIndicatorService } from '@nestjs/terminus';
import { PrismaService } from '../../prisma/prisma.service';

/** Cek koneksi database dengan query ringan (`SELECT 1`). */
@Injectable()
export class PrismaHealthIndicator {
  private readonly logger = new Logger(PrismaHealthIndicator.name);

  constructor(
    private readonly indicatorService: HealthIndicatorService,
    private readonly prisma: PrismaService,
  ) {}

  async isHealthy(key: string): Promise<HealthIndicatorResult> {
    const indicator = this.indicatorService.check(key);
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return indicator.up();
    } catch (error) {
      // Alasan kegagalan hanya ke log: endpoint ini publik dan pesan error Prisma
      // memuat host dan port database.
      this.logger.error(
        `Cek database gagal: ${error instanceof Error ? error.message : 'unknown'}`,
      );
      return indicator.down();
    }
  }
}
