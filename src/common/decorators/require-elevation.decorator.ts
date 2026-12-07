import { SetMetadata, applyDecorators } from '@nestjs/common';
import { RequireActiveShift } from './require-active-shift.decorator';

export const REQUIRE_ELEVATION_KEY = 'requireElevation';

/**
 * Aksi dispatch manual: butuh elevation token valid di header `X-Elevation-Token` (PRD 7.3) dan, untuk
 * ADMIN, shift aktif. Kedua syarat dipasang bersamaan supaya tidak ada aksi manual yang lupa salah satunya.
 */
export const RequireElevation = (): MethodDecorator & ClassDecorator =>
  applyDecorators(SetMetadata(REQUIRE_ELEVATION_KEY, true), RequireActiveShift());
