import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { Env } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.service';
import { loadActiveUser } from './active-user';

/**
 * Memvalidasi access token lalu memuat user dari database di setiap request. Satu query
 * ringan per request dibayar supaya akun yang dinonaktifkan atau diubah perannya langsung
 * berlaku, tanpa menunggu access token 15 menit habis.
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get('JWT_ACCESS_SECRET', { infer: true }),
      // Dikunci ke satu algoritma agar token dengan `alg` lain (mis. "none") ditolak.
      algorithms: ['HS256'],
    });
  }

  async validate(payload: unknown): Promise<AuthenticatedUser> {
    const userId = (payload as { sub?: unknown } | null)?.sub;
    if (typeof userId !== 'string') throw new UnauthorizedException();

    const user = await loadActiveUser(this.prisma, userId);
    if (!user) throw new UnauthorizedException();
    return user;
  }
}
