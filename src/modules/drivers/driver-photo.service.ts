import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { PrismaService } from '../../prisma/prisma.service';
import { contentTypeOfKey, detectImageType, extensionOf } from '../storage/image-type';
import { StorageService, StoredFile } from '../storage/storage.service';
import { DriverItem, UploadedImage } from './dto/drivers.dto';
import { DRIVER_INCLUDE, toDriverItem } from './driver-mapper';
import { DriverRealtimeService } from './driver-realtime.service';
import { driverNotFound } from './drivers.service';

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

const photoNotFound = (): NotFoundException =>
  new NotFoundException({
    code: ERROR_CODES.DRIVER_PHOTO_NOT_FOUND,
    message: 'Driver belum punya foto',
  });

export interface DriverPhoto extends StoredFile {
  contentType: string;
}

/** Foto driver (FR-DRV-01). Jenis berkas ditentukan dari isinya; nama dan tipe dari klien diabaikan. */
@Injectable()
export class DriverPhotoService {
  private readonly logger = new Logger(DriverPhotoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly live: DriverRealtimeService,
  ) {}

  /** Mengganti foto: berkas baru disimpan lebih dulu, baru yang lama dihapus. */
  async upload(id: string, file: UploadedImage | undefined): Promise<DriverItem> {
    if (!file?.buffer?.length) {
      throw new BadRequestException({
        code: ERROR_CODES.FILE_REQUIRED,
        message: 'Berkas foto wajib diunggah di field "file"',
      });
    }
    const type = detectImageType(file.buffer);
    if (!type) {
      throw new BadRequestException({
        code: ERROR_CODES.FILE_TYPE_INVALID,
        message: 'Foto harus berformat JPEG, PNG, atau WebP',
      });
    }
    const before = await this.prisma.driver.findUnique({
      where: { id },
      select: { photoKey: true },
    });
    if (!before) throw driverNotFound();

    const key = await this.storage.save(`drivers/${id}`, extensionOf(type), file.buffer);
    try {
      const row = await this.prisma.driver.update({
        where: { id },
        data: { photoKey: key },
        include: DRIVER_INCLUDE,
      });
      await this.discard(before.photoKey);
      this.live.updated(row);
      return toDriverItem(row, new Date());
    } catch (error) {
      await this.discard(key);
      throw error;
    }
  }

  async open(id: string): Promise<DriverPhoto> {
    const driver = await this.prisma.driver.findUnique({
      where: { id },
      select: { photoKey: true },
    });
    if (!driver) throw driverNotFound();
    if (!driver.photoKey) throw photoNotFound();

    const stored = await this.storage.open(driver.photoKey);
    if (!stored) throw photoNotFound();
    return { ...stored, contentType: contentTypeOfKey(driver.photoKey) };
  }

  async remove(id: string): Promise<DriverItem> {
    const driver = await this.prisma.driver.findUnique({
      where: { id },
      select: { photoKey: true },
    });
    if (!driver) throw driverNotFound();

    const row = await this.prisma.driver.update({
      where: { id },
      data: { photoKey: null },
      include: DRIVER_INCLUDE,
    });
    await this.discard(driver.photoKey);
    this.live.updated(row);
    return toDriverItem(row, new Date());
  }

  /** Gagal menghapus berkas lama tidak boleh menggagalkan permintaan; cukup dicatat. */
  private async discard(key: string | null): Promise<void> {
    if (!key) return;
    try {
      await this.storage.remove(key);
    } catch (error) {
      this.logger.warn(`Gagal menghapus berkas foto lama: ${String(error)}`);
    }
  }
}
