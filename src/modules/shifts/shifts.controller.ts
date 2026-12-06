import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Audit } from '../../common/decorators/audit.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireActiveShift } from '../../common/decorators/require-active-shift.decorator';
import { AnyRole, Roles } from '../../common/decorators/roles.decorator';
import { Paginated } from '../../common/dto/pagination';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import {
  CurrentShiftResponseDto,
  EndShiftBodyDto,
  ForceEndShiftBodyDto,
  ListShiftsQueryDto,
  ShiftItem,
  ShiftListResponseDto,
  ShiftResponseDto,
  StartShiftResponseDto,
  StartShiftResult,
} from './dto/shifts.dto';
import { ShiftsService } from './shifts.service';

const ENTITY = 'AdminShift';

/** Absensi shift admin (FR-SHF-01..05). */
@ApiTags('shifts')
@ApiBearerAuth()
@Controller('shifts')
export class ShiftsController {
  constructor(private readonly shifts: ShiftsService) {}

  @Post('start')
  @Roles(Role.ADMIN)
  @Audit('shift.start', ENTITY)
  @ApiOperation({
    summary: 'Mulai shift',
    description:
      'Hanya satu shift yang boleh aktif pada satu waktu. Respons memuat `pendingHandover`: ' +
      'catatan serah terima dari shift sebelumnya yang belum dibaca.',
  })
  @ApiCreatedResponse({ type: StartShiftResponseDto })
  @ApiConflictResponse({ description: 'Sudah ada shift aktif (`SHIFT_ALREADY_ACTIVE`)' })
  start(@CurrentUser() user: AuthenticatedUser): Promise<StartShiftResult> {
    return this.shifts.start(user);
  }

  @Post('end')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @Audit('shift.end', ENTITY)
  @ApiOperation({
    summary: 'Akhiri shift',
    description: 'Mengakhiri shift milik sendiri. Catatan serah terima wajib diisi.',
  })
  @ApiOkResponse({ type: ShiftResponseDto })
  @ApiConflictResponse({ description: 'Tidak sedang bertugas (`NO_ACTIVE_SHIFT`)' })
  end(@CurrentUser() user: AuthenticatedUser, @Body() body: EndShiftBodyDto): Promise<ShiftItem> {
    return this.shifts.end(user, body);
  }

  @Get('current')
  @AnyRole()
  @ApiOperation({
    summary: 'Shift yang sedang berjalan',
    description: '`data` bernilai null bila tidak ada admin yang sedang bertugas.',
  })
  @ApiOkResponse({ type: CurrentShiftResponseDto })
  current(): Promise<ShiftItem | null> {
    return this.shifts.current();
  }

  @Get()
  @AnyRole()
  @ApiOperation({
    summary: 'Riwayat shift',
    description: 'Terbaru lebih dulu, dengan filter admin, status, dan rentang waktu mulai.',
  })
  @ApiOkResponse({ type: ShiftListResponseDto })
  list(@Query() query: ListShiftsQueryDto): Promise<Paginated<ShiftItem>> {
    return this.shifts.list(query);
  }

  @Post(':id/handover/read')
  @Roles(Role.ADMIN)
  @RequireActiveShift()
  @HttpCode(HttpStatus.OK)
  @Audit('shift.handover_read', ENTITY)
  @ApiOperation({
    summary: 'Tandai catatan serah terima sudah dibaca',
    description:
      'Dilakukan admin yang sedang bertugas atas catatan shift orang lain yang sudah berakhir. ' +
      'Aman dipanggil berulang.',
  })
  @ApiOkResponse({ type: ShiftResponseDto })
  @ApiNotFoundResponse({ description: 'Shift tidak ada (`SHIFT_NOT_FOUND`)' })
  @ApiForbiddenResponse({ description: 'Belum memulai shift (`ACTIVE_SHIFT_REQUIRED`)' })
  @ApiConflictResponse({ description: 'Catatan tidak bisa ditandai (`HANDOVER_NOT_AVAILABLE`)' })
  markHandoverRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<ShiftItem> {
    return this.shifts.markHandoverRead(user, id);
  }

  @Post(':id/force-end')
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.OK)
  @Audit('shift.force_end', ENTITY)
  @ApiOperation({
    summary: 'Tutup paksa shift',
    description:
      'OWNER menutup shift yang tertinggal. `reason` wajib dan tersimpan di audit log serta ' +
      'ringkasan shift.',
  })
  @ApiOkResponse({ type: ShiftResponseDto })
  @ApiNotFoundResponse({ description: 'Shift tidak ada (`SHIFT_NOT_FOUND`)' })
  @ApiConflictResponse({ description: 'Shift sudah berakhir (`SHIFT_ALREADY_ENDED`)' })
  forceEnd(
    @CurrentUser() owner: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: ForceEndShiftBodyDto,
  ): Promise<ShiftItem> {
    return this.shifts.forceEnd(owner, id, body);
  }
}
