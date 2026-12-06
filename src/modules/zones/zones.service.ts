import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { isForeignKeyViolation, isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditContext } from '../audit/audit-context';
import { CreateZoneBody, UpdateZoneBody, ZoneItem } from './dto/zones.dto';
import { buildNeighborRows, normalizeNeighborIds } from './zones.rules';

const WITH_NEIGHBORS = {
  neighbors: { select: { neighborId: true }, orderBy: { neighborId: 'asc' } },
  _count: { select: { landmarks: true } },
} satisfies Prisma.ZoneInclude;
type ZoneRow = Prisma.ZoneGetPayload<{ include: typeof WITH_NEIGHBORS }>;

const toItem = (row: ZoneRow): ZoneItem => ({
  id: row.id,
  code: row.code,
  name: row.name,
  neighborIds: row.neighbors.map((neighbor) => neighbor.neighborId),
  landmarkCount: row._count.landmarks,
});

const zoneNotFound = (): NotFoundException =>
  new NotFoundException({ code: ERROR_CODES.ZONE_NOT_FOUND, message: 'Zona tidak ditemukan' });

const codeTaken = (): ConflictException =>
  new ConflictException({ code: ERROR_CODES.ZONE_CODE_TAKEN, message: 'Kode zona sudah dipakai' });

const zoneInUse = (
  landmarkCount: number,
  orderCount: number,
  driverCount: number,
): ConflictException =>
  new ConflictException({
    code: ERROR_CODES.ZONE_IN_USE,
    message:
      'Zona masih dipakai patokan, driver, atau order. Pindahkan atau hapus patokannya terlebih dulu; zona yang sudah dipakai order tidak bisa dihapus.',
    details: { landmarkCount, orderCount, driverCount },
  });

const invalidNeighbors = (message: string, ids?: string[]): BadRequestException =>
  new BadRequestException({
    code: ERROR_CODES.ZONE_NEIGHBOR_INVALID,
    message,
    details: ids ? { ids } : undefined,
  });

@Injectable()
export class ZonesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditContext: AuditContext,
  ) {}

  async list(): Promise<ZoneItem[]> {
    const rows = await this.prisma.zone.findMany({
      include: WITH_NEIGHBORS,
      orderBy: { code: 'asc' },
    });
    return rows.map(toItem);
  }

  async create(input: CreateZoneBody): Promise<ZoneItem> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const zone = await tx.zone.create({ data: { code: input.code, name: input.name } });
        await this.replaceNeighbors(tx, zone.id, input.neighborIds);
        return this.reload(tx, zone.id);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw codeTaken();
      throw error;
    }
  }

  async update(id: string, patch: UpdateZoneBody): Promise<ZoneItem> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const before = await tx.zone.findUnique({ where: { id }, include: WITH_NEIGHBORS });
        if (!before) throw zoneNotFound();

        this.auditContext.setBefore(toItem(before));
        if (patch.code !== undefined || patch.name !== undefined) {
          await tx.zone.update({ where: { id }, data: { code: patch.code, name: patch.name } });
        }
        if (patch.neighborIds !== undefined) await this.replaceNeighbors(tx, id, patch.neighborIds);
        return this.reload(tx, id);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw codeTaken();
      throw error;
    }
  }

  /** Menghapus zona (relasi tetangganya ikut terhapus). Ditolak selama masih dipakai patokan atau order. */
  async remove(id: string): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const before = await tx.zone.findUnique({ where: { id }, include: WITH_NEIGHBORS });
        if (!before) throw zoneNotFound();
        const orderCount = await tx.order.count({ where: { pickupZoneId: id } });
        const driverCount = await tx.driver.count({ where: { zoneId: id } });
        if (before._count.landmarks > 0 || orderCount > 0 || driverCount > 0) {
          throw zoneInUse(before._count.landmarks, orderCount, driverCount);
        }
        this.auditContext.setBefore(toItem(before));
        await tx.zone.delete({ where: { id } });
      });
    } catch (error) {
      if (isForeignKeyViolation(error)) throw zoneInUse(0, 0, 0);
      throw error;
    }
  }

  /**
   * Mengganti seluruh set tetangga sebuah zona. Baris lama (kedua arah) dihapus lebih dulu lalu
   * ditulis ulang, sehingga zona yang dilepas juga kehilangan relasi baliknya.
   */
  private async replaceNeighbors(
    tx: Prisma.TransactionClient,
    zoneId: string,
    neighborIds: string[],
  ): Promise<void> {
    const { ids, includesSelf } = normalizeNeighborIds(zoneId, neighborIds);
    if (includesSelf) throw invalidNeighbors('Zona tidak bisa menjadi tetangga dirinya sendiri');

    const found = await tx.zone.findMany({ where: { id: { in: ids } }, select: { id: true } });
    const missing = ids.filter((id) => !found.some((zone) => zone.id === id));
    if (missing.length > 0)
      throw invalidNeighbors('Ada zona tetangga yang tidak ditemukan', missing);

    await tx.zoneNeighbor.deleteMany({ where: { OR: [{ zoneId }, { neighborId: zoneId }] } });
    await tx.zoneNeighbor.createMany({ data: buildNeighborRows(zoneId, ids) });
  }

  private async reload(tx: Prisma.TransactionClient, id: string): Promise<ZoneItem> {
    return toItem(await tx.zone.findUniqueOrThrow({ where: { id }, include: WITH_NEIGHBORS }));
  }
}
