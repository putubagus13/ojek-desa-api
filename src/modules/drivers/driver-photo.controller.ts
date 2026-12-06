import {
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Audit } from '../../common/decorators/audit.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { SkipEnvelope } from '../../common/decorators/skip-envelope.decorator';
import { DriverItem, DriverResponseDto, UploadedImage } from './dto/drivers.dto';
import { DriverPhotoService, MAX_PHOTO_BYTES } from './driver-photo.service';

/** Foto driver: data pribadi, jadi dibaca lewat endpoint ber-token, bukan folder statis. */
@ApiTags('drivers')
@ApiBearerAuth()
@Controller('drivers/:id/photo')
export class DriverPhotoController {
  constructor(private readonly photos: DriverPhotoService) {}

  @Post()
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.OK)
  @Audit('driver.photo.upload', 'Driver')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'JPEG, PNG, atau WebP, maksimal 2 MB',
        },
      },
    },
  })
  @ApiOperation({
    summary: 'Unggah foto driver',
    description:
      'Field `file`: JPEG, PNG, atau WebP, maksimal 2 MB. Jenis berkas dicek dari isinya, bukan nama atau Content-Type. Mengganti foto lama.',
  })
  @ApiOkResponse({ type: DriverResponseDto })
  @ApiBadRequestResponse({
    description:
      'Berkas kosong (`FILE_REQUIRED`) atau bukan gambar yang didukung (`FILE_TYPE_INVALID`). Lebih dari 2 MB → 413 `PAYLOAD_TOO_LARGE`.',
  })
  @ApiNotFoundResponse({ description: 'Driver tidak ada (`DRIVER_NOT_FOUND`)' })
  upload(
    @Param('id') id: string,
    @UploadedFile() file: UploadedImage | undefined,
  ): Promise<DriverItem> {
    return this.photos.upload(id, file);
  }

  @Get()
  @Roles(Role.OWNER, Role.ADMIN, Role.COORDINATOR)
  @SkipEnvelope()
  @Header('Cache-Control', 'private, no-cache')
  @ApiOperation({
    summary: 'Ambil foto driver',
    description: 'Berkas gambar (bukan JSON). Perlu token, jadi ambil sebagai blob lalu tampilkan.',
  })
  @ApiProduces('image/jpeg', 'image/png', 'image/webp')
  @ApiNotFoundResponse({
    description: 'Driver atau fotonya tidak ada (`DRIVER_NOT_FOUND`, `DRIVER_PHOTO_NOT_FOUND`)',
  })
  async read(@Param('id') id: string): Promise<StreamableFile> {
    const photo = await this.photos.open(id);
    return new StreamableFile(photo.stream, { type: photo.contentType, length: photo.size });
  }

  @Delete()
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.OK)
  @Audit('driver.photo.delete', 'Driver')
  @ApiOperation({ summary: 'Hapus foto driver' })
  @ApiOkResponse({ type: DriverResponseDto })
  @ApiNotFoundResponse({ description: 'Driver tidak ada (`DRIVER_NOT_FOUND`)' })
  remove(@Param('id') id: string): Promise<DriverItem> {
    return this.photos.remove(id);
  }
}
