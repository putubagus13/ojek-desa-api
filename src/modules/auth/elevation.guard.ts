import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { REQUIRE_ELEVATION_KEY } from '../../common/decorators/require-elevation.decorator';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { elevationInvalid, elevationRequired } from './auth.errors';
import { DispatchKeyService } from './dispatch-key.service';
import { ELEVATION_HEADER } from './elevation-token';

export type ElevatedRequest = Request & { user?: AuthenticatedUser; elevation?: { id: string } };

/**
 * Menegakkan `@RequireElevation()`. Berjalan setelah login, peran, dan shift. Hasilnya (`elevation.id`)
 * dibaca interceptor audit untuk menandai aksi sebagai "elevated" dan mencatat id elevation-nya.
 */
@Injectable()
export class ElevationGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly keys: DispatchKeyService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<boolean | undefined>(REQUIRE_ELEVATION_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required) return true;

    const request = context.switchToHttp().getRequest<ElevatedRequest>();
    if (!request.user) throw elevationInvalid();
    const header = request.headers[ELEVATION_HEADER];
    const token = Array.isArray(header) ? header[0] : header;
    if (!token) throw elevationRequired();

    request.elevation = { id: (await this.keys.authorize(token, request.user)).elevationId };
    return true;
  }
}
