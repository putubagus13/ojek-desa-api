import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Audit } from '../../common/decorators/audit.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AnyRole, Roles } from '../../common/decorators/roles.decorator';
import { Paginated } from '../../common/dto/pagination';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import {
  SettingHistoryItem,
  SettingItem,
  SettingsHistoryQueryDto,
  SettingsHistoryResponseDto,
  SettingsResponseDto,
  UpdateSettingsBodyDto,
} from './dto/settings.dto';
import { SETTINGS_AUDIT_ACTION, SETTINGS_AUDIT_ENTITY, SettingsService } from './settings.service';

/** Pengaturan aplikasi (FR-TRF-01, FR-SET-01): dibaca semua yang login, diubah OWNER. */
@ApiTags('settings')
@ApiBearerAuth()
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @AnyRole()
  @ApiOperation({
    summary: 'Daftar pengaturan',
    description:
      'Semua pengaturan beserta nilai yang berlaku, nilai bawaan, satuan, dan keterangan. ' +
      'Jarak dalam meter, uang dalam rupiah, faktor dalam persen bulat.',
  })
  @ApiOkResponse({ type: SettingsResponseDto })
  list(): Promise<SettingItem[]> {
    return this.settings.list();
  }

  @Put()
  @Roles(Role.OWNER)
  @Audit(SETTINGS_AUDIT_ACTION, SETTINGS_AUDIT_ENTITY)
  @ApiOperation({
    summary: 'Ubah pengaturan',
    description:
      'Mengubah sebagian pengaturan sekaligus. `reason` (opsional) menjadi catatan perubahan ' +
      'yang tampil di `GET /settings/history`. Perubahan langsung berlaku, termasuk untuk ' +
      'quote tarif berikutnya.',
  })
  @ApiOkResponse({ type: SettingsResponseDto, description: 'Daftar pengaturan terbaru' })
  @ApiBadRequestResponse({
    description:
      'Nilai/key tidak valid (`VALIDATION_ERROR`) atau kombinasi antar-pengaturan tidak masuk akal (`SETTINGS_INCONSISTENT`)',
  })
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: UpdateSettingsBodyDto,
  ): Promise<SettingItem[]> {
    return this.settings.update(actor, body);
  }

  @Get('history')
  @Roles(Role.OWNER)
  @ApiOperation({
    summary: 'Riwayat perubahan pengaturan',
    description:
      'Catatan siapa mengubah apa dan kapan: nilai lama → baru beserta alasannya. Terbaru lebih dulu.',
  })
  @ApiOkResponse({ type: SettingsHistoryResponseDto })
  history(@Query() query: SettingsHistoryQueryDto): Promise<Paginated<SettingHistoryItem>> {
    return this.settings.history(query);
  }
}
