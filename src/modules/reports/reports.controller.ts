import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import { DailyReport } from './daily-report.rules';
import {
  DailyReportQueryDto,
  DailyReportResponseDto,
  DriversReport,
  DriversReportResponseDto,
  ReportRangeQueryDto,
  ShiftsReport,
  ShiftsReportResponseDto,
} from './dto/reports.dto';
import { ReportsService } from './reports.service';

const RANGE_ERROR =
  'Tanggal tidak valid, terbalik, atau lebih dari 93 hari (`REPORT_RANGE_INVALID`)';

/** Laporan (FR-RPT-01..03): hanya dibaca OWNER dan ADMIN; tanggal menurut zona waktu aplikasi. */
@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
@Roles(Role.OWNER, Role.ADMIN)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('daily')
  @ApiOperation({
    summary: 'Laporan harian',
    description:
      'Order satu hari menurut status, layanan, jam, dan zona jemput. `date` (YYYY-MM-DD) bawaan hari ini.',
  })
  @ApiOkResponse({ type: DailyReportResponseDto })
  daily(@Query() query: DailyReportQueryDto): Promise<DailyReport> {
    return this.reports.daily(query);
  }

  @Get('drivers')
  @ApiOperation({
    summary: 'Laporan per driver',
    description:
      'Order selesai, pembatalan oleh driver, rating, dan kecepatan menekan AMBIL. Bawaan 7 hari terakhir.',
  })
  @ApiOkResponse({ type: DriversReportResponseDto })
  @ApiBadRequestResponse({ description: RANGE_ERROR })
  drivers(@Query() query: ReportRangeQueryDto): Promise<DriversReport> {
    return this.reports.drivers(query);
  }

  @Get('shifts')
  @ApiOperation({
    summary: 'Laporan per shift admin',
    description:
      'Order dibuat, rata-rata waktu konfirmasi, dan konfirmasi lambat (`report.slowConfirmMin`). Bawaan 7 hari terakhir.',
  })
  @ApiOkResponse({ type: ShiftsReportResponseDto })
  @ApiBadRequestResponse({ description: RANGE_ERROR })
  shifts(@Query() query: ReportRangeQueryDto): Promise<ShiftsReport> {
    return this.reports.shifts(query);
  }
}
