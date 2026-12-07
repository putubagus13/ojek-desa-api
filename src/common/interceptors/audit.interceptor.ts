import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Observable, mergeMap } from 'rxjs';
import { AuditContext, AuditStore } from '../../modules/audit/audit-context';
import { AuditEntry, AuditService } from '../../modules/audit/audit.service';
import { AUDIT_KEY, AuditMetadata } from '../decorators/audit.decorator';
import { redactSensitive } from '../utils/redact';

type AuditableRequest = Request & { user?: { id: string }; elevation?: { id: string } };

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const UNKNOWN_ENTITY = 'unknown';
const PATH_PREFIX_SEGMENT = /^(api|v\d+)$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Entity cadangan dari rute: segmen pertama setelah `/api/v1`, mis. `/api/v1/users/:id` → `users`. */
export function deriveEntity(routePath: string): string {
  const segments = routePath
    .split('/')
    .filter((segment) => segment && !PATH_PREFIX_SEGMENT.test(segment));
  return segments[0] ?? UNKNOWN_ENTITY;
}

function extractEntityId(request: AuditableRequest, result: unknown): string | null {
  const fromParams = request.params.id;
  if (typeof fromParams === 'string') return fromParams;
  return isRecord(result) && typeof result.id === 'string' ? result.id : null;
}

function buildData(
  request: AuditableRequest,
  before: unknown,
): Record<string, unknown> | undefined {
  const body =
    isRecord(request.body) && Object.keys(request.body).length > 0 ? request.body : undefined;
  const data = {
    ...(body === undefined ? {} : { body: redactSensitive(body) }),
    ...(before === undefined ? {} : { before: redactSensitive(before) }),
    // Aksi yang dibuka dengan Kunci Dispatch menyimpan id elevation-nya (PRD 7.3).
    ...(request.elevation ? { elevationId: request.elevation.id } : {}),
  };
  return Object.keys(data).length > 0 ? data : undefined;
}

/**
 * Mencatat otomatis setiap aksi tulis (POST/PUT/PATCH/DELETE) oleh user yang login ke
 * `AuditLog` setelah handler berhasil (FR-AUD-01). Aksi yang gagal tidak mengubah data,
 * jadi tidak dicatat. Permintaan publik (login, refresh) dicatat eksplisit oleh service.
 *
 * Gagal menulis audit tidak menggagalkan respons karena perubahan datanya sudah terjadi;
 * kegagalan itu dicatat sebagai error di log supaya terlihat.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
    private readonly auditContext: AuditContext,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<AuditableRequest>();
    const metadata = this.reflector.getAllAndOverride<AuditMetadata | undefined>(AUDIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!request.user || !WRITE_METHODS.has(request.method) || metadata?.skip) return next.handle();

    const store: AuditStore = {};
    // Berlangganan di dalam run() agar handler berjalan dalam konteks AsyncLocalStorage ini.
    return new Observable<unknown>((subscriber) =>
      this.auditContext.run(store, () =>
        next
          .handle()
          .pipe(
            mergeMap((result) =>
              this.recordAndPass(request, request.user?.id, metadata, store, result),
            ),
          )
          .subscribe(subscriber),
      ),
    );
  }

  private async recordAndPass(
    request: AuditableRequest,
    userId: string | undefined,
    metadata: AuditMetadata | undefined,
    store: AuditStore,
    result: unknown,
  ): Promise<unknown> {
    try {
      await this.audit.record(this.buildEntry(request, userId, metadata, store, result));
    } catch (error) {
      this.logger.error(
        `Gagal menulis audit log untuk ${request.method} ${request.path}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
    return result;
  }

  private buildEntry(
    request: AuditableRequest,
    userId: string | undefined,
    metadata: AuditMetadata | undefined,
    store: AuditStore,
    result: unknown,
  ): AuditEntry {
    const routePath = (request.route as { path?: string } | undefined)?.path ?? request.path;
    const body: unknown = request.body;

    return {
      userId,
      action: metadata?.action ?? `${request.method} ${routePath}`,
      entity: metadata?.entity ?? deriveEntity(routePath),
      entityId: extractEntityId(request, result),
      reason: isRecord(body) && typeof body.reason === 'string' ? body.reason : null,
      elevated: request.elevation !== undefined,
      data: buildData(request, store.before),
      ip: request.ip,
    };
  }
}
