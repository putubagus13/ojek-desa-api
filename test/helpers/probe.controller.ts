import { Body, ConflictException, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { Role } from '@prisma/client';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { Audit } from '../../src/common/decorators/audit.decorator';
import { Public } from '../../src/common/decorators/public.decorator';
import { RequireElevation } from '../../src/common/decorators/require-elevation.decorator';
import { Roles } from '../../src/common/decorators/roles.decorator';
import { AuditContext } from '../../src/modules/audit/audit-context';

class ProbeDto extends createZodDto(z.object({ name: z.string().min(3) })) {}

/**
 * Endpoint khusus test. Tidak ada di aplikasi sungguhan; dipasang lewat `createTestApp` untuk
 * membuktikan perilaku global (validasi, envelope, audit) tanpa menunggu modul bisnis.
 * Publik agar bisa diuji dengan user palsu (header `x-test-user-id`), tanpa login.
 */
@Public()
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

/** Endpoint non-publik untuk menguji guard login dan peran dengan token sungguhan. */
@Controller('probe-roles')
export class RoleProbeController {
  @Get('owner')
  @Roles(Role.OWNER)
  ownerOnly(): { ok: true } {
    return { ok: true };
  }

  @Get('admin')
  @Roles(Role.ADMIN, Role.OWNER)
  adminOrOwner(): { ok: true } {
    return { ok: true };
  }

  /** Sengaja tanpa @Roles() dan @Public(): harus ditolak untuk semua orang (fail-closed). */
  @Get('undeclared')
  undeclared(): { ok: true } {
    return { ok: true };
  }
}

/** Aksi yang butuh Kunci Dispatch: dipakai menguji `ElevationGuard` dan audit "elevated" tanpa modul bisnis. */
@Controller('probe-elevated')
export class ElevationProbeController {
  @Post()
  @Roles(Role.OWNER, Role.ADMIN)
  @RequireElevation()
  @Audit('probe.elevated', 'Probe')
  act(@Body() body: { reason?: string }): { ok: true; reason: string | null } {
    return { ok: true, reason: body.reason ?? null };
  }
}
