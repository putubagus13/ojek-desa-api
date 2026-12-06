import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Memuat user aktif dari database. Dipakai setiap request HTTP (`JwtStrategy`) dan saat handshake
 * WebSocket, supaya akun yang dinonaktifkan atau diubah perannya langsung berlaku di keduanya.
 * `null` bila user tidak ada atau sudah nonaktif.
 */
export async function loadActiveUser(
  prisma: PrismaService,
  userId: string,
): Promise<AuthenticatedUser | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      username: true,
      name: true,
      role: true,
      canManualDispatch: true,
      isActive: true,
    },
  });
  if (!user?.isActive) return null;

  const { isActive, ...authenticated } = user;
  void isActive;
  return authenticated;
}
