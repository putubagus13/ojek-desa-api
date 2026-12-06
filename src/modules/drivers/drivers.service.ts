import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DriverAccountStatus, Prisma } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { Paginated, toPaginated, toSkipTake } from '../../common/dto/pagination';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { normalizePhone } from '../../common/utils/phone';
import { phoneSearchTerm } from '../customers/customers.rules';
import { BadRequestException } from '@nestjs/common';
import {
  CreateDriverBody,
  DriverItem,
  ListDriversQuery,
  UpdateDriverBody,
} from './dto/drivers.dto';
import { canTransitionAccount } from './driver-account.rules';
import { normalizePlate } from './driver-fields';
import { DRIVER_INCLUDE, DriverRow, toDriverItem } from './driver-mapper';
import { DriverRealtimeService } from './driver-realtime.service';

export const driverNotFound = (): NotFoundException =>
  new NotFoundException({ code: ERROR_CODES.DRIVER_NOT_FOUND, message: 'Driver tidak ditemukan' });

const phoneTaken = (): ConflictException =>
  new ConflictException({
    code: ERROR_CODES.DRIVER_PHONE_TAKEN,
    message: 'Nomor WhatsApp sudah dipakai driver lain',
  });

const statusInvalid = (message: string): ConflictException =>
  new ConflictException({ code: ERROR_CODES.DRIVER_STATUS_INVALID, message });

function invalid(code: string, message: string): BadRequestException {
  return new BadRequestException({ code, message });
}

function toWhere(query: ListDriversQuery): Prisma.DriverWhereInput {
  const q = query.q?.trim();
  const phoneTerm = q ? phoneSearchTerm(q) : null;
  return {
    accountStatus: query.accountStatus,
    workStatus: query.workStatus,
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { plate: { contains: q, mode: 'insensitive' } },
            ...(phoneTerm ? [{ phone: { contains: phoneTerm } }] : []),
          ],
        }
      : {}),
  };
}

/** Normalisasi masukan yang sudah lolos validasi DTO; menolak bila ternyata tidak bisa dinormalisasi. */
function normalizeFields<T extends { phone?: string; plate?: string }>(body: T): T {
  const phone = body.phone === undefined ? undefined : normalizePhone(body.phone);
  const plate = body.plate === undefined ? undefined : normalizePlate(body.plate);
  if (phone === null) throw invalid(ERROR_CODES.PHONE_INVALID, 'Nomor WhatsApp tidak valid');
  if (plate === null) throw invalid(ERROR_CODES.PLATE_INVALID, 'Plat nomor tidak valid');
  return { ...body, phone, plate };
}

/** Data driver dan status akunnya (FR-DRV-01, FR-DRV-03). Penulisan hanya OWNER (diatur controller). */
@Injectable()
export class DriversService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly live: DriverRealtimeService,
  ) {}

  async list(query: ListDriversQuery): Promise<Paginated<DriverItem>> {
    const where = toWhere(query);
    const now = new Date();
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.driver.findMany({
        where,
        include: DRIVER_INCLUDE,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...toSkipTake(query),
      }),
      this.prisma.driver.count({ where }),
    ]);
    return toPaginated(
      rows.map((row) => toDriverItem(row, now)),
      total,
      query,
    );
  }

  async getItem(id: string): Promise<DriverItem> {
    return toDriverItem(await this.find(id), new Date());
  }

  async create(body: CreateDriverBody): Promise<DriverItem> {
    const data = normalizeFields(body);
    try {
      const row = await this.prisma.driver.create({ data, include: DRIVER_INCLUDE });
      this.live.updated(row);
      return toDriverItem(row, new Date());
    } catch (error) {
      if (isUniqueViolation(error)) throw phoneTaken();
      throw error;
    }
  }

  async update(id: string, patch: UpdateDriverBody): Promise<DriverItem> {
    await this.find(id);
    try {
      const row = await this.prisma.driver.update({
        where: { id },
        data: normalizeFields(patch),
        include: DRIVER_INCLUDE,
      });
      this.live.updated(row);
      return toDriverItem(row, new Date());
    } catch (error) {
      if (isUniqueViolation(error)) throw phoneTaken();
      throw error;
    }
  }

  /** Mengaktifkan driver yang sudah menaut Telegram (atau mengaktifkan kembali yang ditangguhkan). */
  async activate(id: string): Promise<DriverItem> {
    const driver = await this.find(id);
    if (driver.accountStatus === 'ACTIVE') return toDriverItem(driver, new Date());
    if (driver.telegramUserId === null) {
      throw new ConflictException({
        code: ERROR_CODES.DRIVER_NOT_LINKED,
        message:
          'Driver belum menaut akun Telegram. Buat link aktivasi dan minta driver membukanya.',
      });
    }
    this.assertTransition(driver.accountStatus, 'ACTIVE');

    const { count } = await this.prisma.driver.updateMany({
      where: { id, accountStatus: driver.accountStatus, telegramUserId: { not: null } },
      data: { accountStatus: 'ACTIVE' },
    });
    if (count === 0) throw statusInvalid('Status driver baru saja berubah, muat ulang');
    return this.publishAccountChange(id);
  }

  /** Menangguhkan driver: otomatis OFF. Ditolak selama driver masih mengantar order. */
  async suspend(id: string): Promise<DriverItem> {
    const driver = await this.find(id);
    if (driver.accountStatus === 'SUSPENDED') return toDriverItem(driver, new Date());
    if (driver.workStatus === 'BUSY') {
      throw new ConflictException({
        code: ERROR_CODES.DRIVER_BUSY,
        message: 'Driver sedang mengantar order. Tunggu selesai atau ganti driver dulu.',
      });
    }
    this.assertTransition(driver.accountStatus, 'SUSPENDED');

    const { count } = await this.prisma.driver.updateMany({
      where: { id, accountStatus: driver.accountStatus, workStatus: { not: 'BUSY' } },
      data: {
        accountStatus: 'SUSPENDED',
        workStatus: 'OFF',
        zoneId: null,
        readySince: null,
        headingToZone: false,
      },
    });
    if (count === 0) throw statusInvalid('Status driver baru saja berubah, muat ulang');
    return this.publishAccountChange(id, driver.workStatus !== 'OFF');
  }

  private assertTransition(from: DriverAccountStatus, to: DriverAccountStatus): void {
    if (canTransitionAccount(from, to)) return;
    throw statusInvalid(`Driver berstatus ${from} tidak bisa diubah ke ${to}`);
  }

  private async publishAccountChange(id: string, workChanged = false): Promise<DriverItem> {
    const row = await this.find(id);
    this.live.updated(row);
    if (workChanged) this.live.statusChanged(row);
    return toDriverItem(row, new Date());
  }

  private async find(id: string): Promise<DriverRow> {
    const row = await this.prisma.driver.findUnique({ where: { id }, include: DRIVER_INCLUDE });
    if (!row) throw driverNotFound();
    return row;
  }
}
