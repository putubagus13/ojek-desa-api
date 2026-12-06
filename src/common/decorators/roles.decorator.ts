import { SetMetadata } from '@nestjs/common';
import { Role } from '@prisma/client';

export const ROLES_KEY = 'roles';

/** Membatasi endpoint ke peran tertentu. Endpoint tanpa `@Roles()` dan `@Public()` ditolak (403). */
export const Roles = (...roles: Role[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);

/** Untuk endpoint yang memang terbuka bagi semua user yang sudah login (mis. `/auth/me`). */
export const AnyRole = (): MethodDecorator & ClassDecorator =>
  Roles(Role.OWNER, Role.ADMIN, Role.COORDINATOR);
