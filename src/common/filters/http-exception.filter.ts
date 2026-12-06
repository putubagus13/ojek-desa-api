import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodValidationException } from 'nestjs-zod';
import { ZodError } from 'zod';

interface ErrorPayload {
  code: string;
  message: string;
  details?: unknown;
}

interface MappedError {
  status: number;
  error: ErrorPayload;
}

/** Code dan pesan bawaan per status HTTP, dalam Bahasa Indonesia. */
const STATUS_ERRORS: Partial<Record<number, ErrorPayload>> = {
  [HttpStatus.BAD_REQUEST]: { code: 'BAD_REQUEST', message: 'Permintaan tidak valid' },
  [HttpStatus.UNAUTHORIZED]: {
    code: 'UNAUTHORIZED',
    message: 'Anda belum login atau sesi telah berakhir',
  },
  [HttpStatus.FORBIDDEN]: { code: 'FORBIDDEN', message: 'Anda tidak punya akses' },
  [HttpStatus.NOT_FOUND]: { code: 'NOT_FOUND', message: 'Sumber daya tidak ditemukan' },
  [HttpStatus.CONFLICT]: { code: 'CONFLICT', message: 'Terjadi konflik data' },
  [HttpStatus.PAYLOAD_TOO_LARGE]: {
    code: 'PAYLOAD_TOO_LARGE',
    message: 'Ukuran berkas atau data terlalu besar',
  },
  [HttpStatus.UNPROCESSABLE_ENTITY]: {
    code: 'UNPROCESSABLE_ENTITY',
    message: 'Data tidak dapat diproses',
  },
  [HttpStatus.TOO_MANY_REQUESTS]: {
    code: 'TOO_MANY_REQUESTS',
    message: 'Terlalu banyak permintaan, coba lagi nanti',
  },
  [HttpStatus.SERVICE_UNAVAILABLE]: {
    code: 'SERVICE_UNAVAILABLE',
    message: 'Layanan sedang tidak tersedia',
  },
};

const UNMAPPED_HTTP_ERROR: ErrorPayload = {
  code: 'HTTP_ERROR',
  message: 'Permintaan tidak dapat diproses',
};

const VALIDATION_ERROR: ErrorPayload = {
  code: 'VALIDATION_ERROR',
  message: 'Data yang dikirim tidak valid',
};

const INTERNAL_ERROR: ErrorPayload = {
  code: 'INTERNAL_ERROR',
  message: 'Terjadi kesalahan pada server',
};

/** Status mulai dari sini dianggap kegagalan sisi server dan layak dicatat di log. */
const FIRST_SERVER_ERROR_STATUS: number = HttpStatus.INTERNAL_SERVER_ERROR;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function mapValidationError(exception: ZodValidationException): MappedError {
  const zodError = exception.getZodError();
  const details =
    zodError instanceof ZodError
      ? zodError.issues.map((issue) => ({
          path: issue.path.map(String).join('.'),
          message: issue.message,
        }))
      : undefined;

  return { status: HttpStatus.BAD_REQUEST, error: { ...VALIDATION_ERROR, details } };
}

/**
 * Pesan dan code dari exception hanya dipercaya bila developer menyertakan `code` domain
 * (mis. `ORDER_ALREADY_ASSIGNED`). Pesan bawaan Nest berbahasa Inggris, jadi diganti
 * dengan pesan Indonesia berdasarkan status.
 */
function mapHttpException(exception: HttpException): MappedError {
  const status = exception.getStatus();
  const fallback = STATUS_ERRORS[status] ?? UNMAPPED_HTTP_ERROR;
  const body = exception.getResponse();
  if (!isRecord(body)) return { status, error: { ...fallback } };

  const hasDomainCode = typeof body.code === 'string';
  const error: ErrorPayload = {
    code: typeof body.code === 'string' ? body.code : fallback.code,
    message: hasDomainCode && typeof body.message === 'string' ? body.message : fallback.message,
  };
  if (body.details !== undefined) error.details = body.details;
  return { status, error };
}

/**
 * Filter global: semua error keluar dalam bentuk `{ error: { code, message, details? } }`.
 * Error tak terduga tidak pernah mengirim isi aslinya ke klien (bisa memuat kredensial
 * atau data customer); detailnya hanya masuk log.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const request = http.getRequest<Request>();

    const { status, error } = this.toMappedError(exception, request);
    response.status(status).json({ error });
  }

  private toMappedError(exception: unknown, request: Request): MappedError {
    if (exception instanceof ZodValidationException) return mapValidationError(exception);
    if (exception instanceof HttpException) return this.logServerSide(exception, request);

    // Hanya path (tanpa query string) yang dicatat, karena query bisa memuat data customer.
    const stack = exception instanceof Error ? exception.stack : String(exception);
    this.logger.error(`Unhandled exception pada ${request.method} ${request.path}`, stack);
    return { status: HttpStatus.INTERNAL_SERVER_ERROR, error: { ...INTERNAL_ERROR } };
  }

  private logServerSide(exception: HttpException, request: Request): MappedError {
    const mapped = mapHttpException(exception);
    if (mapped.status >= FIRST_SERVER_ERROR_STATUS) {
      this.logger.warn(`${mapped.error.code} pada ${request.method} ${request.path}`);
    }
    return mapped;
  }
}
