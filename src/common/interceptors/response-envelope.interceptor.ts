import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, map } from 'rxjs';
import { SKIP_ENVELOPE_KEY } from '../decorators/skip-envelope.decorator';
import { Paginated } from '../dto/pagination';

function wrap(result: unknown): unknown {
  if (result instanceof Paginated) return { data: result.items, meta: result.meta };
  return { data: result ?? null };
}

/**
 * Semua respons sukses berbentuk `{ data, meta? }` (PRD bagian 13). Controller cukup
 * mengembalikan datanya, atau `Paginated` untuk daftar berpaginasi.
 */
@Injectable()
export class ResponseEnvelopeInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const skip = this.reflector.getAllAndOverride<boolean | undefined>(SKIP_ENVELOPE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    return skip ? next.handle() : next.handle().pipe(map(wrap));
  }
}
