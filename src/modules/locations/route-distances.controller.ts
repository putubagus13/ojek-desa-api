import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { SkipAudit } from '../../common/decorators/audit.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import {
  RouteDistanceBodyDto,
  RouteDistanceResponseDto,
  RouteDistanceResult,
} from './dto/locations.dto';
import { RouteDistanceService } from './route-distance.service';

/** Pembantu form order (FR-ORD-01): hanya OWNER dan ADMIN, seperti order. */
@ApiTags('route-distances')
@ApiBearerAuth()
@Roles(Role.OWNER, Role.ADMIN)
@Controller('route-distances')
export class RouteDistancesController {
  constructor(private readonly distances: RouteDistanceService) {}

  // Sengaja tidak diaudit: badan permintaan berisi koordinat lokasi customer.
  @Post()
  @SkipAudit()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Hitung jarak rute motor dua titik',
    description:
      'Jarak rute motor dari `from` ke `to` lewat gateway peta; tiap ujung titik bebas (`{ lat, lng }`) atau ' +
      'patokan (`{ landmarkId }`). Dua patokan memakai tabel jarak antar patokan, bukan endpoint ini. Hanya ' +
      'tersedia dengan `ROUTING_PROVIDER=maps`. Tidak mengubah data dan tidak dicatat di audit log.',
  })
  @ApiOkResponse({ type: RouteDistanceResponseDto })
  @ApiBadRequestResponse({ description: 'Input tidak valid, atau kedua ujung patokan' })
  @ApiNotFoundResponse({ description: 'Patokan tidak ada (`LANDMARK_NOT_FOUND`)' })
  @ApiUnprocessableEntityResponse({
    description:
      'Tidak ada rute jalan (`ROUTE_UNREACHABLE`) atau provider bukan `maps` (`AUTO_DISTANCE_UNAVAILABLE`)',
  })
  @ApiForbiddenResponse({ description: 'Peran tidak diizinkan (`FORBIDDEN_ROLE`)' })
  async calculate(@Body() body: RouteDistanceBodyDto): Promise<RouteDistanceResult> {
    return { distanceMeters: await this.distances.distanceBetween(body.from, body.to) };
  }
}
