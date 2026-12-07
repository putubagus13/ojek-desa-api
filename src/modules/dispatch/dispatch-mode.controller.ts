import { Body, Controller, Get, HttpCode, HttpStatus, Put } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Audit } from '../../common/decorators/audit.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireElevation } from '../../common/decorators/require-elevation.decorator';
import { AnyRole, Roles } from '../../common/decorators/roles.decorator';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { DispatchModeService } from './dispatch-mode.service';
import {
  DispatchModeResponseDto,
  DispatchModeState,
  SetDispatchModeBodyDto,
} from './dto/dispatch-mode.dto';

@ApiTags('dispatch')
@ApiBearerAuth()
@Controller('dispatch/mode')
export class DispatchModeController {
  constructor(private readonly mode: DispatchModeService) {}

  @Get()
  @AnyRole()
  @ApiOperation({
    summary: 'Mode dispatch global dan keadaan bot',
    description:
      'Untuk banner dashboard. `bot.health = degraded` (tiga gagal beruntun) berarti pertimbangkan mode MANUAL; mode tidak berpindah sendiri. ' +
      'Perubahan datang lewat event `dispatch.mode_changed` dan `bot.health`.',
  })
  @ApiOkResponse({ type: DispatchModeResponseDto })
  state(): Promise<DispatchModeState> {
    return this.mode.current();
  }

  @Put()
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.OK)
  @RequireElevation()
  @Audit('dispatch.mode_change', 'Dispatch')
  @ApiOperation({
    summary: 'Ubah mode dispatch global',
    description:
      'Hanya OWNER dengan Kunci Dispatch (header `X-Elevation-Token`, lihat `POST /auth/elevate`). Alasan wajib. Hanya default dan banner: ' +
      'dispatch otomatis tetap bisa dipakai saat mode MANUAL.',
  })
  @ApiOkResponse({ type: DispatchModeResponseDto })
  @ApiForbiddenResponse({
    description: 'Bukan OWNER, atau tanpa/kedaluwarsa elevation token (`ELEVATION_*`)',
  })
  change(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: SetDispatchModeBodyDto,
  ): Promise<DispatchModeState> {
    return this.mode.change(user, body.mode);
  }
}
