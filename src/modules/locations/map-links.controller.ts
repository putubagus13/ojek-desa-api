import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { SkipAudit } from '../../common/decorators/audit.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { MapLinkResponseDto, MapLinkResult, ResolveMapLinkBodyDto } from './dto/locations.dto';
import { LocationsService } from './locations.service';

/** Pembantu form order (FR-ORD-01): hanya OWNER dan ADMIN, seperti order. */
@ApiTags('map-links')
@ApiBearerAuth()
@Roles(Role.OWNER, Role.ADMIN)
@Controller('map-links')
export class MapLinksController {
  constructor(private readonly locations: LocationsService) {}

  // Sengaja tidak diaudit: badan permintaan berisi link lokasi customer, yang tidak boleh masuk audit log.
  @Post('resolve')
  @SkipAudit()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Baca link peta',
    description:
      'Mengubah link Google Maps (penuh, atau pendek `maps.app.goo.gl`/`goo.gl`) yang disalin dari WhatsApp ' +
      'menjadi koordinat dan teks alamat (reverse geocode gateway peta). `text` bernilai `null` bila alamat tidak ' +
      'ditemukan; koordinat tetap dipakai. Tidak mengubah data dan tidak dicatat di audit log.',
  })
  @ApiOkResponse({ type: MapLinkResponseDto })
  @ApiBadRequestResponse({
    description: 'Bukan link peta yang dikenal atau tanpa koordinat (`MAP_LINK_INVALID`)',
  })
  @ApiForbiddenResponse({ description: 'Peran tidak diizinkan (`FORBIDDEN_ROLE`)' })
  resolve(@Body() body: ResolveMapLinkBodyDto): Promise<MapLinkResult> {
    return this.locations.resolveMapLink(body.url);
  }
}
