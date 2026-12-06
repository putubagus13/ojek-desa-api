import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { isShiftRequirementMet } from '../../modules/shifts/shift.rules';
import { PrismaService } from '../../prisma/prisma.service';
import { ERROR_CODES } from '../constants/error-codes';
import { REQUIRE_ACTIVE_SHIFT_KEY } from '../decorators/require-active-shift.decorator';
import { AuthenticatedUser } from '../types/authenticated-user';

/**
 * Menegakkan `@RequireActiveShift()` (FR-AUTH-03). Shift dicek langsung ke database di setiap
 * request yang memintanya, bukan dari token, supaya shift yang baru ditutup (atau ditutup
 * paksa OWNER) langsung menghentikan akses.
 */
@Injectable()
export class ActiveShiftGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<boolean | undefined>(
      REQUIRE_ACTIVE_SHIFT_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required) return true;

    const user = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>().user;
    if (user && (await this.meetsRequirement(user))) return true;

    throw new ForbiddenException({
      code: ERROR_CODES.ACTIVE_SHIFT_REQUIRED,
      message: 'Mulai shift terlebih dahulu untuk melakukan aksi ini',
    });
  }

  /** Query ke database hanya untuk ADMIN; OWNER dan COORDINATOR tidak bergantung pada shift. */
  private async meetsRequirement(user: AuthenticatedUser): Promise<boolean> {
    if (user.role !== 'ADMIN') return isShiftRequirementMet(user.role, false);

    const shift = await this.prisma.adminShift.findFirst({
      where: { userId: user.id, endedAt: null },
      select: { id: true },
    });
    return isShiftRequirementMet(user.role, shift !== null);
  }
}
