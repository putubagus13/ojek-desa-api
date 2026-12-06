import { Injectable } from '@nestjs/common';
import { ServiceType } from '@prisma/client';
import { SettingsService } from '../settings/settings.service';
import { QuoteBody, QuoteResult } from './dto/tariff.dto';
import { calculateFare } from './tariff.calculator';

/** Layanan yang melibatkan talangan belanja oleh driver (PRD bagian 20). */
const TALANGAN_SERVICES: ReadonlySet<ServiceType> = new Set([ServiceType.TITIP, ServiceType.MAKAN]);

@Injectable()
export class TariffService {
  constructor(private readonly settings: SettingsService) {}

  /**
   * Menghitung tarif memakai pengaturan terkini (FR-TRF-02). Perubahan di `PUT /settings`
   * langsung berlaku untuk quote berikutnya karena pengaturan dibaca setiap kali.
   */
  async quote(input: QuoteBody): Promise<QuoteResult> {
    const { config, talangan } = await this.settings.getTariffSnapshot();
    const fare = calculateFare(input.distanceMeters, config);

    return {
      service: input.service,
      distanceMeters: input.distanceMeters,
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
}
