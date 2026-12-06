import { SetMetadata } from '@nestjs/common';

export const REQUIRE_ACTIVE_SHIFT_KEY = 'requireActiveShift';

/**
 * Aksi ini hanya boleh dilakukan ADMIN yang sedang punya shift aktif (FR-AUTH-03); OWNER
 * dikecualikan. Dipakai untuk aksi order di S3 dan seterusnya.
 */
export const RequireActiveShift = (): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRE_ACTIVE_SHIFT_KEY, true);
