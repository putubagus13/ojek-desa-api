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
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Audit } from '../../common/decorators/audit.decorator';
import { AnyRole, Roles } from '../../common/decorators/roles.decorator';
import { EmptyResponseDto } from '../../common/dto/empty-response.dto';
import {
  CreateLandmarkBodyDto,
  LandmarkItem,
  LandmarkListResponseDto,
  LandmarkResponseDto,
  ListLandmarksQueryDto,
  UpdateLandmarkBodyDto,
} from './dto/landmarks.dto';
import { LandmarksService } from './landmarks.service';

/** Data master patokan (FR-MST-02): dibaca semua yang login, diubah OWNER. */
@ApiTags('landmarks')
@ApiBearerAuth()
@Controller('landmarks')
export class LandmarksController {
  constructor(private readonly landmarks: LandmarksService) {}

  @Get()
  @AnyRole()
  @ApiOperation({
    summary: 'Daftar patokan',
    description: 'Diurutkan menurut nama, tanpa paginasi. Filter `zoneId` dan pencarian nama `q`.',
  })
  @ApiOkResponse({ type: LandmarkListResponseDto })
  list(@Query() query: ListLandmarksQueryDto): Promise<LandmarkItem[]> {
    return this.landmarks.list(query);
  }

  @Post()
  @Roles(Role.OWNER)
  @Audit('landmark.create', 'Landmark')
  @ApiOperation({
    summary: 'Buat patokan',
    description: 'Koordinat dalam derajat desimal (WGS84), dibulatkan ke 6 desimal.',
  })
  @ApiCreatedResponse({ type: LandmarkResponseDto })
  @ApiBadRequestResponse({
    description:
      'Zona tidak ada (`LANDMARK_ZONE_INVALID`) atau koordinat (0,0) (`LANDMARK_COORDINATES_INVALID`)',
  })
  create(@Body() body: CreateLandmarkBodyDto): Promise<LandmarkItem> {
    return this.landmarks.create(body);
  }

  @Patch(':id')
  @Roles(Role.OWNER)
  @Audit('landmark.update', 'Landmark')
  @ApiOperation({ summary: 'Ubah patokan' })
  @ApiOkResponse({ type: LandmarkResponseDto })
  @ApiNotFoundResponse({ description: 'Patokan tidak ada (`LANDMARK_NOT_FOUND`)' })
  update(@Param('id') id: string, @Body() body: UpdateLandmarkBodyDto): Promise<LandmarkItem> {
    return this.landmarks.update(id, body);
  }

  @Delete(':id')
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.OK)
  @Audit('landmark.delete', 'Landmark')
  @ApiOperation({ summary: 'Hapus patokan' })
  @ApiOkResponse({ type: EmptyResponseDto })
  @ApiNotFoundResponse({ description: 'Patokan tidak ada (`LANDMARK_NOT_FOUND`)' })
  @ApiConflictResponse({ description: 'Patokan sudah dipakai order (`LANDMARK_IN_USE`)' })
  async remove(@Param('id') id: string): Promise<null> {
    await this.landmarks.remove(id);
    return null;
  }
}
