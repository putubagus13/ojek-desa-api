import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { AuthenticatedUser } from '../../common/types/authenticated-user';
import { Env } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  dispatchKeyInvalid,
  dispatchKeyLocked,
  dispatchKeyNotAllowed,
  dispatchKeyNotSet,
  dispatchKeyWeak,
  elevationExpired,
  elevationInvalid,
} from './auth.errors';
import {
  DispatchKeyState,
  isWeakPin,
  lockRemainingSeconds,
  registerFailure,
  registerSuccess,
} from './dispatch-key.rules';
import {
  ELEVATION_SCOPE,
  checkElevationBinding,
  elevationSecret,
  keyFingerprint,
  parseElevationClaims,
} from './elevation-token';
import { ElevationResult } from './dto/auth.dto';
import { PasswordService } from './password.service';
import { canUseManualDispatch } from './permissions.rules';

const SECONDS_PER_MINUTE = 60;
const MS_PER_SECOND = 1000;

interface KeyRow extends DispatchKeyState {
  id: string;
  username: string;
  role: Role;
  dispatchKeyHash: string | null;
}

/**
 * Kunci Dispatch (PIN) dan elevation token (FR-AUTH-06..08, PRD 7.3). PIN disimpan sebagai hash argon2
 * (sama seperti password) dan terpisah darinya. Hitungan salah dicatat dalam transaksi dengan kunci baris,
 * sehingga permintaan serentak tidak bisa melewati batas lima percobaan.
 */
@Injectable()
export class DispatchKeyService {
  private readonly secret: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly jwt: JwtService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    config: ConfigService<Env, true>,
  ) {
    this.secret = elevationSecret(
      config.get('JWT_ACCESS_SECRET', { infer: true }),
      config.get('JWT_ELEVATION_SECRET', { infer: true }),
    );
  }

  /** Keadaan kunci milik sendiri untuk `/auth/me` (isi PIN tidak pernah keluar). */
  async stateOf(userId: string): Promise<{ set: boolean; lockedUntil: Date | null }> {
    const row = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { dispatchKeyHash: true, dispatchKeyLockedUntil: true },
    });
    const locked =
      lockRemainingSeconds({ failCount: 0, lockedUntil: row.dispatchKeyLockedUntil }, new Date()) >
      0;
    return {
      set: row.dispatchKeyHash !== null,
      lockedUntil: locked ? row.dispatchKeyLockedUntil : null,
    };
  }

  /** Pemilik mengganti (atau mengatur pertama kali) PIN-nya sendiri; wajib password. Token elevation lama langsung mati. */
  async setOwn(actor: AuthenticatedUser, password: string, newPin: string): Promise<void> {
    if (!canUseManualDispatch(actor)) throw dispatchKeyNotAllowed();
    if (isWeakPin(newPin)) throw dispatchKeyWeak();
    const row = await this.prisma.user.findUniqueOrThrow({
      where: { id: actor.id },
      select: { passwordHash: true },
    });
    if (!(await this.passwords.verify(row.passwordHash, password))) {
      throw new ForbiddenException({
        code: ERROR_CODES.INVALID_CREDENTIALS,
        message: 'Password salah',
      });
    }
    await this.prisma.user.update({
      where: { id: actor.id },
      data: { dispatchKeyHash: await this.passwords.hash(newPin) },
    });
  }

  /** OWNER mengatur atau mereset PIN orang lain; menghapus kunci terkunci dan hitungan salah (PRD 7.3). */
  async reset(targetId: string, pin: string): Promise<void> {
    if (isWeakPin(pin)) throw dispatchKeyWeak();
    const target = await this.prisma.user.findUnique({
      where: { id: targetId },
      select: { role: true, canManualDispatch: true },
    });
    if (!target)
      throw new NotFoundException({
        code: ERROR_CODES.USER_NOT_FOUND,
        message: 'User tidak ditemukan',
      });
    if (!canUseManualDispatch(target)) throw dispatchKeyNotAllowed();
    await this.prisma.user.update({
      where: { id: targetId },
      data: { dispatchKeyHash: await this.passwords.hash(pin), ...asColumns(registerSuccess()) },
    });
  }

  /** Menukar PIN dengan elevation token (FR-AUTH-07). PIN salah menambah hitungan; kelima kalinya mengunci 15 menit. */
  async elevate(
    actor: AuthenticatedUser,
    pin: string,
    ip: string | undefined,
  ): Promise<ElevationResult> {
    if (!canUseManualDispatch(actor)) throw dispatchKeyNotAllowed();
    const row = await this.loadRow(actor.id);
    if (!row.dispatchKeyHash) throw dispatchKeyNotSet();
    const now = new Date();
    const remaining = lockRemainingSeconds(row, now);
    if (remaining > 0) throw dispatchKeyLocked(remaining);

    if (!(await this.passwords.verify(row.dispatchKeyHash, pin)))
      throw await this.recordFailure(row, ip, now);
    if (row.failCount > 0 || row.lockedUntil) {
      await this.prisma.user.update({ where: { id: row.id }, data: asColumns(registerSuccess()) });
    }
    return this.issue(row.id, row.dispatchKeyHash, now);
  }

  /**
   * Memeriksa elevation token pada setiap aksi manual: tanda tangan dan masa berlaku, milik user yang sama,
   * PIN belum berubah, izin dispatch manual masih ada, dan kunci tidak sedang terkunci. Mengembalikan id
   * elevation (jti) untuk audit.
   */
  async authorize(token: string, actor: AuthenticatedUser): Promise<{ elevationId: string }> {
    const claims = parseElevationClaims(await this.verifySignature(token));
    if (!claims) throw elevationInvalid();
    const row = await this.loadRow(actor.id);
    if (checkElevationBinding(claims, row) !== 'OK') throw elevationInvalid();
    if (!canUseManualDispatch(actor)) throw dispatchKeyNotAllowed();
    const remaining = lockRemainingSeconds(row, new Date());
    if (remaining > 0) throw dispatchKeyLocked(remaining);
    return { elevationId: claims.jti };
  }

  private async verifySignature(token: string): Promise<unknown> {
    try {
      // Dikunci ke HS256 dan secret khusus elevation: access token tidak bisa dipakai di sini.
      return await this.jwt.verifyAsync(token, { secret: this.secret, algorithms: ['HS256'] });
    } catch (error) {
      throw error instanceof Error && error.name === 'TokenExpiredError'
        ? elevationExpired()
        : elevationInvalid();
    }
  }

  private async issue(userId: string, keyHash: string, now: Date): Promise<ElevationResult> {
    const minutes = (await this.settings.getValues())['auth.elevationMinutes'];
    const elevationToken = await this.jwt.signAsync(
      { scope: ELEVATION_SCOPE, kf: keyFingerprint(keyHash), jti: randomUUID() },
      {
        secret: this.secret,
        algorithm: 'HS256',
        subject: userId,
        expiresIn: minutes * SECONDS_PER_MINUTE,
      },
    );
    return {
      elevationToken,
      expiresAt: new Date(
        now.getTime() + minutes * SECONDS_PER_MINUTE * MS_PER_SECOND,
      ).toISOString(),
    };
  }

  private async loadRow(id: string): Promise<KeyRow> {
    const row = await this.prisma.user.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        username: true,
        role: true,
        dispatchKeyHash: true,
        dispatchKeyFailCount: true,
        dispatchKeyLockedUntil: true,
      },
    });
    return { ...row, failCount: row.dispatchKeyFailCount, lockedUntil: row.dispatchKeyLockedUntil };
  }

  /** Mencatat PIN salah secara atomik; mengembalikan galat yang tepat (salah, atau baru terkunci). */
  private async recordFailure(row: KeyRow, ip: string | undefined, now: Date): Promise<Error> {
    const outcome = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${row.id} FOR UPDATE`;
      const fresh = await tx.user.findUniqueOrThrow({
        where: { id: row.id },
        select: { dispatchKeyFailCount: true, dispatchKeyLockedUntil: true },
      });
      const state = {
        failCount: fresh.dispatchKeyFailCount,
        lockedUntil: fresh.dispatchKeyLockedUntil,
      };
      const stillLocked = lockRemainingSeconds(state, now);
      if (stillLocked > 0) return { kind: 'LOCKED' as const, seconds: stillLocked };

      const result = registerFailure(state, now);
      await tx.user.update({ where: { id: row.id }, data: asColumns(result.state) });
      await this.audit.record(
        {
          userId: row.id,
          action: result.locked ? 'auth.dispatch_key_locked' : 'auth.dispatch_key_failed',
          entity: 'User',
          entityId: row.id,
          data: { attemptsLeft: result.attemptsLeft },
          ip,
        },
        tx,
      );
      return { kind: result.locked ? ('JUST_LOCKED' as const) : ('FAILED' as const), result };
    });

    if (outcome.kind === 'LOCKED') return dispatchKeyLocked(outcome.seconds);
    if (outcome.kind === 'FAILED') return dispatchKeyInvalid(outcome.result.attemptsLeft);
    const lockedUntil = outcome.result.state.lockedUntil;
    this.realtime.emit('auth.dispatch_key_locked', {
      userId: row.id,
      username: row.username,
      lockedUntil: (lockedUntil ?? now).toISOString(),
    });
    return dispatchKeyLocked(lockRemainingSeconds(outcome.result.state, now));
  }
}

const asColumns = (
  state: DispatchKeyState,
): { dispatchKeyFailCount: number; dispatchKeyLockedUntil: Date | null } => ({
  dispatchKeyFailCount: state.failCount,
  dispatchKeyLockedUntil: state.lockedUntil,
});
