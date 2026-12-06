import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Audit } from '../../common/decorators/audit.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Paginated } from '../../common/dto/pagination';
import {
  ActivationLink,
  ActivationLinkResponseDto,
  CreateDriverBodyDto,
  DriverItem,
  DriverListResponseDto,
  DriverResponseDto,
  ListDriversQueryDto,
  LiveDriver,
  LiveDriversResponseDto,
  UpdateDriverBodyDto,
} from './dto/drivers.dto';
import { DriverLiveService } from './driver-live.service';
import { DriverActivationService } from './driver-activation.service';
import { DriversService } from './drivers.service';

/** Driver (FR-DRV-*): OWNER menulis; OWNER dan ADMIN membaca; panel `live` dibuka semua peran dashboard. */
@ApiTags('drivers')
@ApiBearerAuth()
@Controller('drivers')
export class DriversController {
  constructor(
    private readonly drivers: DriversService,
    private readonly live: DriverLiveService,
    private readonly activation: DriverActivationService,
  ) {}

  @Get('live')
  @Roles(Role.OWNER, Role.ADMIN, Role.COORDINATOR)
  @ApiOperation({
    summary: 'Panel driver',
    description:
      'Driver ACTIVE saja, tanpa nomor telepon. Urutan: READY (terlama menunggu dulu), BUSY, BREAK, UNRESPONSIVE, OFF. ' +
      'Perubahan datang lewat event realtime `driver.status_changed` dan `driver.updated`.',
  })
  @ApiOkResponse({ type: LiveDriversResponseDto })
  liveBoard(): Promise<LiveDriver[]> {
    return this.live.list();
  }

  @Get()
  @Roles(Role.OWNER, Role.ADMIN)
  @ApiOperation({
    summary: 'Daftar driver',
    description: 'Filter `accountStatus`, `workStatus`, dan `q` (nama, nomor, plat).',
  })
  @ApiOkResponse({ type: DriverListResponseDto })
  list(@Query() query: ListDriversQueryDto): Promise<Paginated<DriverItem>> {
    return this.drivers.list(query);
  }

  @Get(':id')
  @Roles(Role.OWNER, Role.ADMIN)
  @ApiOperation({ summary: 'Detail driver' })
  @ApiOkResponse({ type: DriverResponseDto })
  @ApiNotFoundResponse({ description: 'Driver tidak ada (`DRIVER_NOT_FOUND`)' })
  detail(@Param('id') id: string): Promise<DriverItem> {
    return this.drivers.getItem(id);
  }

  @Post()
  @Roles(Role.OWNER)
  @Audit('driver.create', 'Driver')
  @ApiOperation({
    summary: 'Tambah driver',
    description:
      'Driver baru berstatus PENDING_ACTIVATION. Buat link aktivasi lewat `POST /drivers/{id}/activation-link`.',
  })
  @ApiCreatedResponse({ type: DriverResponseDto })
  @ApiBadRequestResponse({ description: 'Input tidak valid (`PHONE_INVALID`, `PLATE_INVALID`)' })
  @ApiConflictResponse({ description: 'Nomor sudah dipakai driver lain (`DRIVER_PHONE_TAKEN`)' })
  create(@Body() body: CreateDriverBodyDto): Promise<DriverItem> {
    return this.drivers.create(body);
  }

  @Patch(':id')
  @Roles(Role.OWNER)
  @Audit('driver.update', 'Driver')
  @ApiOperation({ summary: 'Ubah data driver' })
  @ApiOkResponse({ type: DriverResponseDto })
  @ApiNotFoundResponse({ description: 'Driver tidak ada (`DRIVER_NOT_FOUND`)' })
  @ApiConflictResponse({ description: 'Nomor sudah dipakai driver lain (`DRIVER_PHONE_TAKEN`)' })
  update(@Param('id') id: string, @Body() body: UpdateDriverBodyDto): Promise<DriverItem> {
    return this.drivers.update(id, body);
  }

  @Post(':id/activation-link')
  @Roles(Role.OWNER)
  @Audit('driver.activation-link', 'Driver')
  @ApiOperation({
    summary: 'Buat link aktivasi (dan QR)',
    description:
      'Mengembalikan `link` (`https://t.me/<bot>?start=<kode>`) dan `qrCode` (PNG base64 sebagai data URL). Link sekali pakai, ' +
      'berlaku 24 jam, dan **hanya tampil di respons ini**. Memanggil lagi mematikan link sebelumnya; bila driver sudah ' +
      'menaut Telegram, tautannya dilepas saat itu juga dan driver kembali PENDING_ACTIVATION (HP baru atau hilang).',
  })
  @ApiCreatedResponse({ type: ActivationLinkResponseDto })
  @ApiNotFoundResponse({ description: 'Driver tidak ada (`DRIVER_NOT_FOUND`)' })
  @ApiConflictResponse({ description: 'Driver sedang mengantar order (`DRIVER_BUSY`)' })
  @ApiServiceUnavailableResponse({
    description:
      'Bot belum dikonfigurasi (`BOT_NOT_CONFIGURED`) atau tidak terjangkau (`BOT_UNAVAILABLE`)',
  })
  activationLink(@Param('id') id: string): Promise<ActivationLink> {
    return this.activation.createLink(id);
  }

  @Post(':id/activate')
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.OK)
  @Audit('driver.activate', 'Driver')
  @ApiOperation({
    summary: 'Aktifkan driver',
    description:
      'Untuk driver yang sudah menaut Telegram (LINKED) atau yang ditangguhkan. Memanggil ulang pada driver ACTIVE tidak mengubah apa pun.',
  })
  @ApiOkResponse({ type: DriverResponseDto })
  @ApiNotFoundResponse({ description: 'Driver tidak ada (`DRIVER_NOT_FOUND`)' })
  @ApiConflictResponse({
    description:
      'Belum menaut Telegram (`DRIVER_NOT_LINKED`) atau status tidak sesuai (`DRIVER_STATUS_INVALID`)',
  })
  activate(@Param('id') id: string): Promise<DriverItem> {
    return this.drivers.activate(id);
  }

  @Post(':id/suspend')
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.OK)
  @Audit('driver.suspend', 'Driver')
  @ApiOperation({
    summary: 'Tangguhkan driver',
    description: 'Driver otomatis OFF dan tidak bisa memakai bot. Ditolak selama driver BUSY.',
  })
  @ApiOkResponse({ type: DriverResponseDto })
  @ApiNotFoundResponse({ description: 'Driver tidak ada (`DRIVER_NOT_FOUND`)' })
  @ApiConflictResponse({
    description:
      'Driver sedang BUSY (`DRIVER_BUSY`) atau status tidak sesuai (`DRIVER_STATUS_INVALID`)',
  })
  suspend(@Param('id') id: string): Promise<DriverItem> {
    return this.drivers.suspend(id);
  }
}
