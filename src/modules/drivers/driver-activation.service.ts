import { ConflictException, Injectable } from '@nestjs/common';
import QRCode from 'qrcode';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { TelegramService } from '../telegram/telegram.service';
import { ActivationLink } from './dto/drivers.dto';
import {
  activationExpiry,
  generateActivationCode,
  hashActivationCode,
  looksLikeActivationCode,
} from './driver-activation';
import { DRIVER_INCLUDE } from './driver-mapper';
import { DriverRealtimeService } from './driver-realtime.service';
import { driverNotFound } from './drivers.service';

const QR_WIDTH_PX = 320;
const QR_MARGIN_MODULES = 2;

export type LinkOutcome =
  { status: 'LINKED'; driverName: string } | { status: 'INVALID' } | { status: 'TELEGRAM_TAKEN' };

/**
 * Link aktivasi dan penautan akun Telegram (FR-DRV-02, FR-DRV-06). Kode hanya ada di tautan yang
 * dikembalikan sekali; yang disimpan hanya hash-nya, sehingga tidak bisa dibaca ulang dari database.
 */
@Injectable()
export class DriverActivationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly live: DriverRealtimeService,
  ) {}

  /**
   * Membuat link baru. Link sebelumnya mati, dan bila driver sudah menaut Telegram, tautan itu
   * dilepas saat ini juga (HP hilang atau diganti): driver kembali PENDING_ACTIVATION dan OFF.
   */
  async createLink(id: string, now = new Date()): Promise<ActivationLink> {
    const driver = await this.prisma.driver.findUnique({
      where: { id },
      select: { workStatus: true },
    });
    if (!driver) throw driverNotFound();
    if (driver.workStatus === 'BUSY') {
      throw new ConflictException({
        code: ERROR_CODES.DRIVER_BUSY,
        message: 'Driver sedang mengantar order. Link baru bisa dibuat setelah order selesai.',
      });
    }

    // Username bot dicek sebelum menyentuh data: bot mati tidak boleh melepas tautan driver yang sah.
    const username = await this.telegram.botUsername();
    const code = generateActivationCode();
    const expiresAt = activationExpiry(now);

    const { count } = await this.prisma.driver.updateMany({
      where: { id, workStatus: { not: 'BUSY' } },
      data: {
        activationCodeHash: hashActivationCode(code),
        activationExpiresAt: expiresAt,
        telegramUserId: null,
        accountStatus: 'PENDING_ACTIVATION',
        workStatus: 'OFF',
        zoneId: null,
        readySince: null,
        headingToZone: false,
      },
    });
    if (count === 0) throw driverNotFound();

    await this.publish(id, driver.workStatus !== 'OFF');
    const link = `https://t.me/${username}?start=${code}`;
    const qrCode = await QRCode.toDataURL(link, {
      errorCorrectionLevel: 'M',
      margin: QR_MARGIN_MODULES,
      width: QR_WIDTH_PX,
    });
    return { link, qrCode, expiresAt: expiresAt.toISOString() };
  }

  /**
   * Dipanggil bot saat driver membuka link. Penautan atomik: kode hanya terpakai bila UPDATE
   * berhasil, jadi dua orang yang membuka link yang sama tidak bisa sama-sama menaut.
   */
  async linkTelegram(code: string, telegramUserId: bigint, now = new Date()): Promise<LinkOutcome> {
    if (!looksLikeActivationCode(code)) return { status: 'INVALID' };

    const driver = await this.prisma.driver.findUnique({
      where: { activationCodeHash: hashActivationCode(code) },
      select: { id: true, name: true },
    });
    if (!driver) return { status: 'INVALID' };

    try {
      const { count } = await this.prisma.driver.updateMany({
        where: {
          id: driver.id,
          activationCodeHash: hashActivationCode(code),
          activationExpiresAt: { gt: now },
          accountStatus: 'PENDING_ACTIVATION',
          telegramUserId: null,
        },
        data: {
          telegramUserId,
          accountStatus: 'LINKED',
          activationCodeHash: null,
          activationExpiresAt: null,
        },
      });
      if (count === 0) return { status: 'INVALID' };
    } catch (error) {
      if (isUniqueViolation(error)) return { status: 'TELEGRAM_TAKEN' };
      throw error;
    }
    await this.publish(driver.id, false);
    return { status: 'LINKED', driverName: driver.name };
  }

  private async publish(id: string, workChanged: boolean): Promise<void> {
    const row = await this.prisma.driver.findUnique({ where: { id }, include: DRIVER_INCLUDE });
    if (!row) return;
    this.live.updated(row);
    if (workChanged) this.live.statusChanged(row);
  }
}
