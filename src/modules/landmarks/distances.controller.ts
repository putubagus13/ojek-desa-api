import { Body, Controller, Get, HttpCode, HttpStatus, Patch, Post, Query } from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Audit } from '../../common/decorators/audit.decorator';
import { AnyRole, Roles } from '../../common/decorators/roles.decorator';
import {
  CorrectDistanceBodyDto,
  DistanceItem,
  DistanceListResponseDto,
  ListDistancesQueryDto,
  RecomputeResponseDto,
  RecomputeResult,
} from './dto/distances.dto';
import { DistancesService } from './distances.service';

/** Jarak antar patokan (FR-MST-03, FR-MST-04): dibaca semua yang login, diubah OWNER. */
@ApiTags('landmark-distances')
@ApiBearerAuth()
@Controller()
export class DistancesController {
  constructor(private readonly distances: DistancesService) {}

  @Get('landmark-distances')
  @AnyRole()
  @ApiOperation({
    summary: 'Daftar jarak antar patokan',
    description:
      'Jarak berarah (A→B bisa berbeda dari B→A) dalam meter, tanpa paginasi. Filter `fromId` / `toId`.',
  })
  @ApiOkResponse({ type: DistanceListResponseDto })
  list(@Query() query: ListDistancesQueryDto): Promise<DistanceItem[]> {
    return this.distances.list(query);
  }

  @Post('landmarks/distances/recompute')
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.OK)
  @Audit('landmark.distances_recompute', 'LandmarkDistance')
  @ApiOperation({
    summary: 'Hitung ulang jarak semua patokan',
    description:
      'Meminta layanan routing (OSRM) menghitung jarak rute semua pasangan patokan. Pasangan yang ' +
      'dikoreksi manual dipertahankan. Bila layanan gagal, jarak yang sudah ada tidak berubah.',
  })
  @ApiOkResponse({ type: RecomputeResponseDto })
  @ApiBadGatewayResponse({ description: 'Layanan routing gagal (`ROUTING_UNAVAILABLE`)' })
  @ApiConflictResponse({ description: 'Patokan berubah saat dihitung (`LANDMARKS_CHANGED`)' })
  recompute(): Promise<RecomputeResult> {
    return this.distances.recompute();
  }

  @Patch('landmark-distances')
  @Roles(Role.OWNER)
  @Audit('landmark.distance_correct', 'LandmarkDistance')
  @ApiOperation({
    summary: 'Koreksi jarak manual',
    description:
      'Menetapkan jarak sebuah pasangan patokan. Bernilai tetap: tidak tertimpa hitung ulang. ' +
      'Secara bawaan berlaku dua arah (`bothDirections`).',
  })
  @ApiOkResponse({ type: DistanceListResponseDto, description: 'Baris yang ditetapkan' })
  @ApiNotFoundResponse({ description: 'Patokan tidak ada (`LANDMARK_NOT_FOUND`)' })
  correct(@Body() body: CorrectDistanceBodyDto): Promise<DistanceItem[]> {
    return this.distances.correct(body);
  }
}
