import { Role } from '@prisma/client';

/**
 * User yang sedang login, dibaca ulang dari database di setiap request (lihat `JwtStrategy`)
 * sehingga perubahan peran atau penonaktifan langsung berlaku tanpa menunggu token habis.
 */
export interface AuthenticatedUser {
  id: string;
  username: string;
  name: string;
  role: Role;
  canManualDispatch: boolean;
}
