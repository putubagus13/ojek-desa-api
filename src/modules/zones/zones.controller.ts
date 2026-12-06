import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Audit } from '../../common/decorators/audit.decorator';
import { AnyRole, Roles } from '../../common/decorators/roles.decorator';
import { EmptyResponseDto } from '../../common/dto/empty-response.dto';
import {
  CreateZoneBodyDto,
  UpdateZoneBodyDto,
  ZoneItem,
  ZoneListResponseDto,
  ZoneResponseDto,
} from './dto/zones.dto';
import { ZonesService } from './zones.service';

/** Data master zona (FR-MST-01): dibaca semua yang login, diubah OWNER. */
@ApiTags('zones')
@ApiBearerAuth()
@Controller('zones')
export class ZonesController {
  constructor(private readonly zones: ZonesService) {}

  @Get()
  @AnyRole()
  @ApiOperation({
    summary: 'Daftar zona',
    description: 'Diurutkan menurut kode, beserta id zona tetangganya.',
  })
  @ApiOkResponse({ type: ZoneListResponseDto })
  list(): Promise<ZoneItem[]> {
    return this.zones.list();
  }

  @Post()
  @Roles(Role.OWNER)
  @Audit('zone.create', 'Zone')
  @ApiOperation({
    summary: 'Buat zona',
    description:
      'Relasi tetangga otomatis dua arah: menetapkan A bertetangga dengan B juga menjadikan B bertetangga dengan A.',
  })
  @ApiCreatedResponse({ type: ZoneResponseDto })
  @ApiConflictResponse({ description: 'Kode sudah dipakai (`ZONE_CODE_TAKEN`)' })
  @ApiBadRequestResponse({ description: 'Tetangga tidak valid (`ZONE_NEIGHBOR_INVALID`)' })
  create(@Body() body: CreateZoneBodyDto): Promise<ZoneItem> {
    return this.zones.create(body);
  }

  @Patch(':id')
  @Roles(Role.OWNER)
  @Audit('zone.update', 'Zone')
  @ApiOperation({
    summary: 'Ubah zona',
    description:
      '`neighborIds` mengganti seluruh set tetangga; zona yang dilepas juga kehilangan relasi baliknya.',
  })
  @ApiOkResponse({ type: ZoneResponseDto })
  @ApiNotFoundResponse({ description: 'Zona tidak ada (`ZONE_NOT_FOUND`)' })
  @ApiConflictResponse({ description: 'Kode sudah dipakai (`ZONE_CODE_TAKEN`)' })
  update(@Param('id') id: string, @Body() body: UpdateZoneBodyDto): Promise<ZoneItem> {
    return this.zones.update(id, body);
  }

  @Delete(':id')
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.OK)
  @Audit('zone.delete', 'Zone')
  @ApiOperation({
    summary: 'Hapus zona',
    description: 'Relasi tetangganya ikut terhapus. Ditolak selama zona masih punya patokan.',
  })
  @ApiOkResponse({ type: EmptyResponseDto })
  @ApiNotFoundResponse({ description: 'Zona tidak ada (`ZONE_NOT_FOUND`)' })
  @ApiConflictResponse({ description: 'Zona masih dipakai patokan atau order (`ZONE_IN_USE`)' })
  async remove(@Param('id') id: string): Promise<null> {
    await this.zones.remove(id);
    return null;
  }
}
