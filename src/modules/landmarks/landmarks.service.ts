import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { isForeignKeyViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditContext } from '../audit/audit-context';
import {
  CreateLandmarkBody,
  LandmarkItem,
  ListLandmarksQuery,
  UpdateLandmarkBody,
} from './dto/landmarks.dto';
import { compareNames, coordinatesChanged, isNullIsland, roundCoordinate } from './landmarks.rules';

const WITH_ZONE = { zone: { select: { code: true } } } satisfies Prisma.LandmarkInclude;
type LandmarkRow = Prisma.LandmarkGetPayload<{ include: typeof WITH_ZONE }>;

const toItem = (row: LandmarkRow): LandmarkItem => ({
  id: row.id,
  name: row.name,
  lat: row.lat,
  lng: row.lng,
  zoneId: row.zoneId,
  zoneCode: row.zone.code,
});

const landmarkInUse = (orderCount?: number): ConflictException =>
  new ConflictException({
    code: ERROR_CODES.LANDMARK_IN_USE,
    message: 'Patokan sudah dipakai order sehingga tidak bisa dihapus.',
    details: orderCount === undefined ? undefined : { orderCount },
  });

const landmarkNotFound = (): NotFoundException =>
  new NotFoundException({
    code: ERROR_CODES.LANDMARK_NOT_FOUND,
    message: 'Patokan tidak ditemukan',
  });

const invalidZone = (): BadRequestException =>
  new BadRequestException({
    code: ERROR_CODES.LANDMARK_ZONE_INVALID,
    message: 'Zona yang dipilih tidak ditemukan',
  });

const invalidCoordinates = (): BadRequestException =>
  new BadRequestException({
    code: ERROR_CODES.LANDMARK_COORDINATES_INVALID,
    message: 'Koordinat (0, 0) tidak valid. Pilih titik di peta desa.',
  });

@Injectable()
export class LandmarksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditContext: AuditContext,
  ) {}

  /** Semua patokan (jumlahnya terbatas dan dipakai combobox/peta), diurutkan alfabet menurut nama. */
  async list(query: ListLandmarksQuery): Promise<LandmarkItem[]> {
    const rows = await this.prisma.landmark.findMany({
      where: {
        zoneId: query.zoneId,
        name: query.q ? { contains: query.q, mode: 'insensitive' } : undefined,
      },
      include: WITH_ZONE,
    });
    return rows.map(toItem).sort(compareNames);
  }

  async create(input: CreateLandmarkBody): Promise<LandmarkItem> {
    if (isNullIsland(input.lat, input.lng)) throw invalidCoordinates();
    return this.prisma.$transaction(async (tx) => {
      await this.assertZoneExists(tx, input.zoneId);
      const created = await tx.landmark.create({
        data: {
          name: input.name,
          lat: roundCoordinate(input.lat),
          lng: roundCoordinate(input.lng),
          zoneId: input.zoneId,
        },
        include: WITH_ZONE,
      });
      return toItem(created);
    });
  }

  async update(id: string, patch: UpdateLandmarkBody): Promise<LandmarkItem> {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.landmark.findUnique({ where: { id }, include: WITH_ZONE });
      if (!before) throw landmarkNotFound();

      const lat = patch.lat === undefined ? before.lat : roundCoordinate(patch.lat);
      const lng = patch.lng === undefined ? before.lng : roundCoordinate(patch.lng);
      if (isNullIsland(lat, lng)) throw invalidCoordinates();
      if (patch.zoneId !== undefined) await this.assertZoneExists(tx, patch.zoneId);

      this.auditContext.setBefore(toItem(before));
      if (coordinatesChanged(before, { lat, lng })) {
        // Jarak hasil hitung otomatis miliknya kini basi; manual tetap (FR-MST-04). Hitung ulang untuk mengisinya.
        await tx.landmarkDistance.deleteMany({
          where: { isManual: false, OR: [{ fromId: id }, { toId: id }] },
        });
      }
      const updated = await tx.landmark.update({
        where: { id },
        data: { name: patch.name, lat, lng, zoneId: patch.zoneId },
        include: WITH_ZONE,
      });
      return toItem(updated);
    });
  }

  /** Ditolak selama masih ada order yang memakai patokan ini sebagai jemput atau tujuan. */
  async remove(id: string): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const before = await tx.landmark.findUnique({ where: { id }, include: WITH_ZONE });
        if (!before) throw landmarkNotFound();
        const orderCount = await tx.order.count({
          where: { OR: [{ pickupLandmarkId: id }, { dropLandmarkId: id }] },
        });
        if (orderCount > 0) throw landmarkInUse(orderCount);
        this.auditContext.setBefore(toItem(before));
        await tx.landmark.delete({ where: { id } });
      });
    } catch (error) {
      if (isForeignKeyViolation(error)) throw landmarkInUse();
      throw error;
    }
  }

  private async assertZoneExists(tx: Prisma.TransactionClient, zoneId: string): Promise<void> {
    const zone = await tx.zone.findUnique({ where: { id: zoneId }, select: { id: true } });
    if (!zone) throw invalidZone();
  }
}
