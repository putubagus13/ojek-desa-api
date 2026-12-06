import { Injectable } from '@nestjs/common';
import { ServiceType } from '@prisma/client';
import { DistancesService } from '../landmarks/distances.service';
import { SettingsService } from '../settings/settings.service';
import { QuoteBody, QuoteResult } from './dto/tariff.dto';
import { calculateFare } from './tariff.calculator';

/** Layanan yang melibatkan talangan belanja oleh driver (PRD bagian 20). */
const TALANGAN_SERVICES: ReadonlySet<ServiceType> = new Set([ServiceType.TITIP, ServiceType.MAKAN]);

@Injectable()
export class TariffService {
  constructor(
    private readonly settings: SettingsService,
    private readonly distances: DistancesService,
  ) {}

  /**
   * Menghitung tarif memakai pengaturan terkini (FR-TRF-02). Perubahan di `PUT /settings`
   * langsung berlaku untuk quote berikutnya karena pengaturan dibaca setiap kali.
   */
  async quote(input: QuoteBody): Promise<QuoteResult> {
    const { meters, source, route } = await this.resolveDistance(input);
    const { config, talangan } = await this.settings.getTariffSnapshot();
    const fare = calculateFare(meters, config);

    return {
      service: input.service,
      distanceMeters: meters,
      distanceSource: source,
      route,
      fare: fare.fare,
      isOutOfZone: fare.isOutOfZone,
      breakdown: {
        band: fare.band,
        billableKm: fare.billableKm,
        rawFare: fare.rawFare,
        roundingStep: config.roundingStep,
        minFare: config.minFare,
        perKmFare: config.perKmFare,
        outOfZoneFactorPercent: config.outOfZoneFactorPercent,
      },
      talangan: TALANGAN_SERVICES.has(input.service) ? talangan : null,
    };
  }

  /** Jarak dari tabel antar patokan, atau jarak manual untuk titik bebas (validasi DTO menjamin salah satunya). */
  private async resolveDistance(input: QuoteBody): Promise<{
    meters: number;
    source: QuoteResult['distanceSource'];
    route: QuoteResult['route'];
  }> {
    if (input.distanceMeters !== undefined) {
      return { meters: input.distanceMeters, source: 'MANUAL', route: null };
    }
    const found = await this.distances.routeBetween(
      input.pickupLandmarkId ?? '',
      input.dropLandmarkId ?? '',
    );
    return {
      meters: found.meters,
      source: 'LANDMARKS',
      route: { pickup: found.pickup, drop: found.drop },
    };
  }
}
