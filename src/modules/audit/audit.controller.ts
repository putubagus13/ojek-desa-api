import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import { Paginated } from '../../common/dto/pagination';
import { AuditService } from './audit.service';
import { AuditLogItem, AuditLogListResponseDto, ListAuditLogsQueryDto } from './dto/audit.dto';

/**
 * Hanya baca. Sengaja tidak ada endpoint tulis, ubah, atau hapus: audit log tidak boleh
 * bisa diubah lewat API (NFR-06).
 */
@ApiTags('audit')
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @Roles(Role.OWNER)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Daftar audit log',
    description:
      'Riwayat aksi tulis, terbaru lebih dulu. Hanya OWNER. Baris `LoginAttempt` mencatat ' +
      'percobaan login; `entityId`-nya adalah hash username+IP, bukan username.',
  })
  @ApiOkResponse({ type: AuditLogListResponseDto, description: 'Daftar berpaginasi' })
  list(@Query() query: ListAuditLogsQueryDto): Promise<Paginated<AuditLogItem>> {
    return this.audit.list(query);
  }
}
