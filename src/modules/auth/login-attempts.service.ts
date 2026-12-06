import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  AUTH_AUDIT_ACTIONS,
  LOGIN_ATTEMPT_ENTITY,
  LOGIN_LOCK_WINDOW_MINUTES,
} from './auth.constants';
import { evaluateLoginLock } from './login-throttle.rules';

const MS_PER_MINUTE = 60 * 1000;

/**
 * Menghitung dan mencatat percobaan login (FR-AUTH-04) memakai tabel AuditLog, sehingga
 * tahan restart dan tidak butuh penyimpanan tambahan. Satu baris = satu percobaan, dengan
 * `entityId` berupa hash username+IP (lihat `loginAttemptKey`).
 */
@Injectable()
export class LoginAttemptsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Melempar 429 `LOGIN_LOCKED` bila kunci ini sudah mencapai batas kegagalan. */
  async assertNotLocked(key: string, now = new Date()): Promise<void> {
    const since = new Date(now.getTime() - LOGIN_LOCK_WINDOW_MINUTES * MS_PER_MINUTE);
    const rows = await this.prisma.auditLog.findMany({
      where: {
        entity: LOGIN_ATTEMPT_ENTITY,
        entityId: key,
        action: { in: [AUTH_AUDIT_ACTIONS.LOGIN, AUTH_AUDIT_ACTIONS.LOGIN_FAILED] },
        createdAt: { gt: since },
      },
      select: { action: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });

    const status = evaluateLoginLock(
      rows.map((row) => ({ at: row.createdAt, success: row.action === AUTH_AUDIT_ACTIONS.LOGIN })),
      now,
    );
    if (!status.locked) return;

    throw new HttpException(
      {
        code: ERROR_CODES.LOGIN_LOCKED,
        message: 'Terlalu banyak percobaan login. Coba lagi beberapa saat lagi.',
        details: { retryAfterSeconds: status.retryAfterSeconds },
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  async recordFailure(
    key: string,
    ip: string | undefined,
    userId: string | null,
    reason: 'unknown_user' | 'wrong_password' | 'inactive',
  ): Promise<void> {
    await this.audit.record({
      userId,
      action: AUTH_AUDIT_ACTIONS.LOGIN_FAILED,
      entity: LOGIN_ATTEMPT_ENTITY,
      entityId: key,
      data: { reason },
      ip,
    });
  }

  /** Dicatat di dalam transaksi pembuatan sesi, supaya sesi dan jejaknya selalu bersamaan. */
  recordSuccess(
    key: string,
    ip: string | undefined,
    userId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    return this.audit.record(
      {
        userId,
        action: AUTH_AUDIT_ACTIONS.LOGIN,
        entity: LOGIN_ATTEMPT_ENTITY,
        entityId: key,
        ip,
      },
      tx,
    );
  }
}
