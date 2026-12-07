import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma, User } from '@prisma/client';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ShiftsService } from '../shifts/shifts.service';
import { ACCESS_TOKEN_TTL_SECONDS, AUTH_AUDIT_ACTIONS } from './auth.constants';
import { invalidCredentials, invalidRefreshToken } from './auth.errors';
import { AccessTokenResult, LoginResult, MeResult, UserProfile } from './dto/auth.dto';
import { LoginAttemptsService } from './login-attempts.service';
import { loginAttemptKey } from './login-throttle.rules';
import { PasswordService } from './password.service';
import { DispatchKeyService } from './dispatch-key.service';
import { canUseManualDispatch } from './permissions.rules';
import { decideRefresh } from './refresh-token.rules';
import { generateRefreshToken, hashToken, refreshTokenExpiry } from './token.utils';

export type LoginOutcome = LoginResult & { refreshToken: string };
export type RefreshOutcome = AccessTokenResult & { refreshToken: string };

function toProfile(user: AuthenticatedUser | User): UserProfile {
  const { id, username, name, role, canManualDispatch } = user;
  return { id, username, name, role, canManualDispatch };
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly passwords: PasswordService,
    private readonly attempts: LoginAttemptsService,
    private readonly audit: AuditService,
    private readonly shifts: ShiftsService,
    private readonly dispatchKeys: DispatchKeyService,
  ) {}

  /**
   * Login (FR-AUTH-01). Semua kegagalan (username tidak ada, password salah, akun nonaktif)
   * menghasilkan respons yang sama agar tidak membocorkan akun mana yang terdaftar, dan
   * password selalu diverifikasi supaya waktu responsnya pun sama.
   */
  async login(input: { username: string; password: string }, ip?: string): Promise<LoginOutcome> {
    const key = loginAttemptKey(input.username, ip);
    await this.attempts.assertNotLocked(key);

    const user = await this.prisma.user.findUnique({ where: { username: input.username } });
    const passwordMatches = await this.checkPassword(user, input.password);

    if (!user || !passwordMatches || !user.isActive) {
      const reason = !user ? 'unknown_user' : !passwordMatches ? 'wrong_password' : 'inactive';
      await this.attempts.recordFailure(key, ip, user?.id ?? null, reason);
      throw invalidCredentials();
    }

    const refreshToken = await this.createSession(user.id, (tx) =>
      this.attempts.recordSuccess(key, ip, user.id, tx),
    );
    return { ...(await this.issueAccessToken(user.id)), user: toProfile(user), refreshToken };
  }

  /**
   * Menukar refresh token dengan access token baru dan merotasi refresh token (FR-AUTH-02).
   * Token lama langsung dicabut; memakainya lagi dianggap indikasi pencurian.
   */
  async refresh(rawToken: string, ip?: string): Promise<RefreshOutcome> {
    const now = new Date();
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(rawToken) },
      include: { user: { select: { isActive: true } } },
    });
    if (!record) throw invalidRefreshToken();

    const decision = decideRefresh(record, now);
    if (decision === 'REUSED') await this.revokeAllSessions(record.userId, ip);
    if (decision !== 'OK') throw invalidRefreshToken();
    if (!record.user.isActive) throw invalidRefreshToken();

    const refreshToken = await this.rotate(record.id, record.userId, now);
    return { ...(await this.issueAccessToken(record.userId)), refreshToken };
  }

  /** Mencabut refresh token perangkat ini (bila ada) dan mencatat logout. */
  async logout(user: AuthenticatedUser, rawToken: string | undefined, ip?: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      if (rawToken) {
        await tx.refreshToken.updateMany({
          where: { tokenHash: hashToken(rawToken), userId: user.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await this.audit.record(
        {
          userId: user.id,
          action: AUTH_AUDIT_ACTIONS.LOGOUT,
          entity: 'User',
          entityId: user.id,
          ip,
        },
        tx,
      );
    });
  }

  async me(user: AuthenticatedUser): Promise<MeResult> {
    return {
      user: toProfile(user),
      permissions: { canManualDispatch: canUseManualDispatch(user) },
      dispatchKey: await this.keyState(user.id),
      activeShift: await this.shifts.activeFor(user.id),
    };
  }

  private async keyState(userId: string): Promise<MeResult['dispatchKey']> {
    const state = await this.dispatchKeys.stateOf(userId);
    return { set: state.set, lockedUntil: state.lockedUntil?.toISOString() ?? null };
  }

  /** Untuk user yang tidak ada, tetap menghabiskan waktu verifikasi agar respons tidak bisa dibedakan. */
  private async checkPassword(user: User | null, plain: string): Promise<boolean> {
    if (user) return this.passwords.verify(user.passwordHash, plain);
    await this.passwords.burn(plain);
    return false;
  }

  private async issueAccessToken(userId: string): Promise<AccessTokenResult> {
    const accessToken = await this.jwt.signAsync({ sub: userId });
    return { accessToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
  }

  /** Membuat refresh token baru; `inTransaction` memungkinkan pemanggil menulis jejak yang atomik. */
  private async createSession(
    userId: string,
    inTransaction: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<string> {
    const rawToken = generateRefreshToken();
    await this.prisma.$transaction(async (tx) => {
      await tx.refreshToken.create({ data: this.newTokenData(userId, rawToken, new Date()) });
      await inTransaction(tx);
    });
    return rawToken;
  }

  /**
   * Pencabutan memakai `updateMany` bersyarat `revokedAt: null` lalu cek `count`: bila dua
   * permintaan memakai token yang sama bersamaan, hanya satu yang berhasil merotasi.
   */
  private async rotate(tokenId: string, userId: string, now: Date): Promise<string> {
    const rawToken = generateRefreshToken();
    const rotated = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.refreshToken.updateMany({
        where: { id: tokenId, revokedAt: null },
        data: { revokedAt: now },
      });
      if (count === 0) return false;
      await tx.refreshToken.create({ data: this.newTokenData(userId, rawToken, now) });
      return true;
    });
    if (!rotated) throw invalidRefreshToken();
    return rawToken;
  }

  private newTokenData(
    userId: string,
    rawToken: string,
    now: Date,
  ): Prisma.RefreshTokenUncheckedCreateInput {
    return { userId, tokenHash: hashToken(rawToken), expiresAt: refreshTokenExpiry(now) };
  }

  private async revokeAllSessions(userId: string, ip?: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        {
          userId,
          action: AUTH_AUDIT_ACTIONS.REFRESH_REUSE_DETECTED,
          entity: 'User',
          entityId: userId,
          ip,
        },
        tx,
      );
    });
  }
}
