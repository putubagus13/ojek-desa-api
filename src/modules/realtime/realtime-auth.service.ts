import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import { z } from 'zod';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { PrismaService } from '../../prisma/prisma.service';
import { loadActiveUser } from '../auth/active-user';

/** Peran yang boleh mendengarkan event order: sama dengan yang boleh membaca order. */
const ALLOWED_ROLES: readonly Role[] = [Role.OWNER, Role.ADMIN];

const handshakeAuthSchema = z.object({ token: z.string().min(1) });
const accessPayloadSchema = z.object({ sub: z.string().min(1), exp: z.number() });
const MS_PER_SECOND = 1000;

export type RealtimeAuthFailure = 'UNAUTHORIZED' | 'FORBIDDEN_ROLE';

export interface RealtimeSession {
  user: AuthenticatedUser;
  /** Kapan access token habis; koneksi harus diputus saat itu. */
  expiresAt: Date;
}

/** Memeriksa access token pada handshake Socket.IO dengan aturan yang sama seperti HTTP. */
@Injectable()
export class RealtimeAuthService {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  /** @returns sesi, atau kode kegagalan bila token tidak valid, user nonaktif, atau peran tidak berhak. */
  async authenticate(handshakeAuth: unknown): Promise<RealtimeSession | RealtimeAuthFailure> {
    const input = handshakeAuthSchema.safeParse(handshakeAuth);
    if (!input.success) return 'UNAUTHORIZED';

    const payload = await this.verify(input.data.token);
    if (!payload) return 'UNAUTHORIZED';

    const user = await loadActiveUser(this.prisma, payload.sub);
    if (!user) return 'UNAUTHORIZED';
    if (!ALLOWED_ROLES.includes(user.role)) return 'FORBIDDEN_ROLE';
    return { user, expiresAt: new Date(payload.exp * MS_PER_SECOND) };
  }

  private async verify(token: string): Promise<z.infer<typeof accessPayloadSchema> | null> {
    try {
      // Dikunci ke HS256 seperti JwtStrategy agar token dengan `alg` lain ditolak.
      const payload: unknown = await this.jwt.verifyAsync(token, { algorithms: ['HS256'] });
      const parsed = accessPayloadSchema.safeParse(payload);
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }
}
