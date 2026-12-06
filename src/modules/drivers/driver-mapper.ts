import { Prisma } from '@prisma/client';
import { API_PREFIX } from '../../common/constants/app.constants';
import { DriverItem, LiveDriver } from './dto/drivers.dto';
import { waitingMinutes } from './driver-work.rules';

export const DRIVER_INCLUDE = {
  zone: { select: { id: true, code: true, name: true } },
} satisfies Prisma.DriverInclude;

export type DriverRow = Prisma.DriverGetPayload<{ include: typeof DRIVER_INCLUDE }>;

/** Foto diambil lewat endpoint ber-token (data pribadi), bukan URL statis. */
export const photoUrlOf = (row: Pick<DriverRow, 'id' | 'photoKey'>): string | null =>
  row.photoKey ? `/${API_PREFIX}/drivers/${row.id}/photo` : null;

/** Link aktivasi yang belum kedaluwarsa; selebihnya dianggap tidak ada. */
function pendingActivation(row: DriverRow, now: Date): string | null {
  const expiresAt = row.activationExpiresAt;
  return row.activationCodeHash && expiresAt && expiresAt > now ? expiresAt.toISOString() : null;
}

export function toDriverItem(row: DriverRow, now: Date): DriverItem {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    vehicle: row.vehicle,
    plate: row.plate,
    photoUrl: photoUrlOf(row),
    accountStatus: row.accountStatus,
    workStatus: row.workStatus,
    zone: row.zone,
    linked: row.telegramUserId !== null,
    activationExpiresAt: pendingActivation(row, now),
    lastActivityAt: row.lastActivityAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Kartu panel: tanpa nomor telepon, karena panel juga dibuka COORDINATOR. */
export function toLiveDriver(row: DriverRow, todayOrders: number, now: Date): LiveDriver {
  return {
    id: row.id,
    name: row.name,
    vehicle: row.vehicle,
    plate: row.plate,
    photoUrl: photoUrlOf(row),
    workStatus: row.workStatus,
    zone: row.zone,
    headingToZone: row.headingToZone,
    readySince: row.readySince?.toISOString() ?? null,
    waitingMinutes: waitingMinutes(row, now),
    lastActivityAt: row.lastActivityAt?.toISOString() ?? null,
    todayOrders,
  };
}
