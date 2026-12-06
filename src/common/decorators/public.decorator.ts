import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Endpoint yang memang boleh diakses tanpa login (mis. login, refresh, health).
 * Semua endpoint lain wajib login dan wajib mendeklarasikan `@Roles()`.
 */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);
