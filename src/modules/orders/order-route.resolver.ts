import { BadRequestException, Injectable } from '@nestjs/common';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { PrismaService } from '../../prisma/prisma.service';
import { DistancesService } from '../landmarks/distances.service';

interface MapPin {
  lat?: number;
  lng?: number;
}
type PickupInput = { landmarkId: string } | ({ text: string; zoneId: string } & MapPin);
type DropInput = { landmarkId: string } | ({ text: string } & MapPin);

/** Hasil satu ujung rute; `lat`/`lng` hanya terisi untuk titik bebas berpin. */
interface ResolvedPoint extends MapPin {
  landmarkId: string | null;
  text: string;
}

export interface RouteInput {
  pickup: PickupInput;
  drop: DropInput;
  distanceMeters?: number;
}

export interface ResolvedRoute {
  pickupLandmarkId: string | null;
  dropLandmarkId: string | null;
  pickupText: string;
  dropText: string;
  pickupLat: number | null;
  pickupLng: number | null;
  dropLat: number | null;
  dropLng: number | null;
  pickupZoneId: string;
  distanceMeters: number;
}

/**
 * Mengubah masukan rute (patokan atau titik bebas) menjadi data yang disimpan di order: teks
 * (snapshot nama patokan), zona jemput, dan jarak. Jarak dari tabel antar patokan bila keduanya
 * patokan; selain itu jarak manual dari admin.
 */
@Injectable()
export class OrderRouteResolver {
  constructor(
    private readonly prisma: PrismaService,
    private readonly distances: DistancesService,
  ) {}

  async resolve(input: RouteInput): Promise<ResolvedRoute> {
    const pickup = await this.resolvePickup(input.pickup);
    const drop = await this.resolveDrop(input.drop);
    const distanceMeters = await this.resolveDistance(input, pickup.landmarkId, drop.landmarkId);

    return {
      pickupLandmarkId: pickup.landmarkId,
      dropLandmarkId: drop.landmarkId,
      pickupText: pickup.text,
      dropText: drop.text,
      pickupLat: pickup.lat ?? null,
      pickupLng: pickup.lng ?? null,
      dropLat: drop.lat ?? null,
      dropLng: drop.lng ?? null,
      pickupZoneId: pickup.zoneId,
      distanceMeters,
    };
  }

  private async resolvePickup(pickup: PickupInput): Promise<ResolvedPoint & { zoneId: string }> {
    if ('landmarkId' in pickup) {
      const landmark = await this.distances.findLandmark(pickup.landmarkId);
      return { landmarkId: landmark.id, text: landmark.name, zoneId: landmark.zoneId };
    }
    const zone = await this.prisma.zone.findUnique({
      where: { id: pickup.zoneId },
      select: { id: true },
    });
    if (!zone) {
      throw new BadRequestException({
        code: ERROR_CODES.ORDER_ZONE_INVALID,
        message: 'Zona titik jemput tidak ditemukan',
      });
    }
    return {
      landmarkId: null,
      text: pickup.text,
      zoneId: zone.id,
      lat: pickup.lat,
      lng: pickup.lng,
    };
  }

  private async resolveDrop(drop: DropInput): Promise<ResolvedPoint> {
    if ('landmarkId' in drop) {
      const landmark = await this.distances.findLandmark(drop.landmarkId);
      return { landmarkId: landmark.id, text: landmark.name };
    }
    return { landmarkId: null, text: drop.text, lat: drop.lat, lng: drop.lng };
  }

  private async resolveDistance(
    input: RouteInput,
    pickupId: string | null,
    dropId: string | null,
  ): Promise<number> {
    if (pickupId && dropId) return (await this.distances.routeBetween(pickupId, dropId)).meters;
    if (input.distanceMeters === undefined) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Jarak wajib diisi untuk titik bebas',
      });
    }
    return input.distanceMeters;
  }
}
