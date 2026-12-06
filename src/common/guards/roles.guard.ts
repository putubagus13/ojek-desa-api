import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import type { Request } from 'express';
import { ERROR_CODES } from '../constants/error-codes';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { AuthenticatedUser } from '../types/authenticated-user';

const forbidden = (): ForbiddenException =>
  new ForbiddenException({
    code: ERROR_CODES.FORBIDDEN_ROLE,
    message: 'Anda tidak punya akses ke fitur ini',
  });

/**
 * Menegakkan `@Roles()`. Sengaja fail-closed: endpoint non-publik yang lupa mendeklarasikan
 * peran ditolak untuk semua orang, supaya endpoint baru tidak terbuka tanpa disengaja
 * (aturan "endpoint wajib punya guard eksplisit").
 */
@Injectable()
export class RolesGuard implements CanActivate {
  private readonly logger = new Logger(RolesGuard.name);

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, targets)) return true;

    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, targets);
    if (!required?.length) {
      this.logger.warn(
        `${context.getClass().name}.${context.getHandler().name} tidak punya @Roles() atau @Public()`,
      );
      throw forbidden();
    }

    const user = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>().user;
    if (!user || !required.includes(user.role)) throw forbidden();
    return true;
  }
}
