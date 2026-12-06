import { Body, ConflictException, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { Audit } from '../../src/common/decorators/audit.decorator';
import { AuditContext } from '../../src/modules/audit/audit-context';

class ProbeDto extends createZodDto(z.object({ name: z.string().min(3) })) {}

/**
 * Endpoint khusus test. Tidak ada di aplikasi sungguhan; dipasang lewat `createTestApp` untuk
 * membuktikan perilaku global (validasi, envelope, audit) tanpa menunggu modul bisnis.
 */
@Controller('probe')
export class ProbeController {
  constructor(private readonly auditContext: AuditContext) {}

  @Get()
  list(): string[] {
    return [];
  }

  @Post()
  @Audit('probe.create', 'Probe')
  create(@Body() body: ProbeDto): { id: string; name: string } {
    return { id: 'probe-1', name: body.name };
  }

  @Patch(':id')
  @Audit('probe.update', 'Probe')
  update(@Param('id') id: string, @Body() body: ProbeDto): { id: string; name: string } {
    this.auditContext.setBefore({ name: 'nama-lama', password: 'sandi-lama' });
    return { id, name: body.name };
  }

  /** Tanpa @Audit(): dipakai untuk menguji nama aksi cadangan dari rute. */
  @Post(':id/action')
  action(@Param('id') id: string): { id: string } {
    return { id };
  }

  @Post('boom')
  boom(): never {
    throw new ConflictException({ code: 'PROBE_CONFLICT', message: 'Bentrok' });
  }
}
