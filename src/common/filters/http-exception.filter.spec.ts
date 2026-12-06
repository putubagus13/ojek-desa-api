import {
  ArgumentsHost,
  ConflictException,
  HttpException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ZodValidationException } from 'nestjs-zod';
import { z } from 'zod';
import { HttpExceptionFilter } from './http-exception.filter';

interface CapturedResponse {
  status: number;
  body: { error: { code: string; message: string; details?: unknown } };
}

function runFilter(exception: unknown): CapturedResponse {
  const captured: Partial<CapturedResponse> = {};
  const response = {
    status: (code: number) => {
      captured.status = code;
      return response;
    },
    json: (body: CapturedResponse['body']) => {
      captured.body = body;
    },
  };
  const request = { method: 'GET', path: '/orders' };
  const host = {
    switchToHttp: () => ({ getResponse: () => response, getRequest: () => request }),
  } as unknown as ArgumentsHost;

  new HttpExceptionFilter().catch(exception, host);
  return captured as CapturedResponse;
}

describe('HttpExceptionFilter', () => {
  let loggerError: jest.SpyInstance;

  beforeEach(() => {
    loggerError = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('meneruskan code dan message domain apa adanya dengan status aslinya', () => {
    const result = runFilter(
      new ConflictException({
        code: 'ORDER_ALREADY_ASSIGNED',
        message: 'Order sudah punya driver',
      }),
    );

    expect(result.status).toBe(409);
    expect(result.body).toEqual({
      error: { code: 'ORDER_ALREADY_ASSIGNED', message: 'Order sudah punya driver' },
    });
  });

  it('memetakan exception bawaan Nest ke code standar dengan pesan Indonesia', () => {
    const notFound = runFilter(new NotFoundException());
    const unauthorized = runFilter(new UnauthorizedException());

    expect(notFound.status).toBe(404);
    expect(notFound.body.error).toEqual({
      code: 'NOT_FOUND',
      message: 'Sumber daya tidak ditemukan',
    });
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.body.error.code).toBe('UNAUTHORIZED');
    expect(unauthorized.body.error.message).not.toBe('Unauthorized');
  });

  it('memberi code HTTP_ERROR dan pesan generik untuk status yang tidak dipetakan', () => {
    const result = runFilter(new HttpException('I am a teapot', 418));

    expect(result.status).toBe(418);
    expect(result.body.error.code).toBe('HTTP_ERROR');
    expect(result.body.error.message).not.toMatch(/teapot/i);
  });

  it('mengubah kegagalan validasi zod menjadi 400 VALIDATION_ERROR dengan details per field', () => {
    const parsed = z.object({ name: z.string() }).safeParse({});
    if (parsed.success) throw new Error('skema seharusnya gagal');

    const result = runFilter(new ZodValidationException(parsed.error));

    expect(result.status).toBe(400);
    expect(result.body.error.code).toBe('VALIDATION_ERROR');
    expect(result.body.error.message).toBe('Data yang dikirim tidak valid');
    expect(result.body.error.details).toEqual([
      { path: 'name', message: expect.any(String) as string },
    ]);
  });

  it('meneruskan details status dependensi pada 503 (health check)', () => {
    const details = { database: { status: 'down' } };

    const result = runFilter(new ServiceUnavailableException({ status: 'error', details }));

    expect(result.status).toBe(503);
    expect(result.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(result.body.error.details).toEqual(details);
  });

  it('tidak menyertakan kunci details bila tidak ada', () => {
    const result = runFilter(new NotFoundException());

    expect('details' in result.body.error).toBe(false);
  });

  it('menjawab 500 generik untuk error tak terduga tanpa membocorkan isinya', () => {
    const secretMessage = 'koneksi gagal ke postgresql://ojek:rahasia123@db:5432/ojek_desa';

    const result = runFilter(new Error(secretMessage));

    expect(result.status).toBe(500);
    expect(result.body.error).toEqual({
      code: 'INTERNAL_ERROR',
      message: 'Terjadi kesalahan pada server',
    });
    expect(JSON.stringify(result.body)).not.toContain('rahasia123');
  });

  it('mencatat error tak terduga ke log (bukan ke klien)', () => {
    runFilter(new Error('boom'));

    expect(loggerError).toHaveBeenCalledTimes(1);
  });

  it('tetap menjawab 500 bila yang dilempar bukan instance Error', () => {
    const result = runFilter('string liar');

    expect(result.status).toBe(500);
    expect(result.body.error.code).toBe('INTERNAL_ERROR');
  });

  it('memakai pesan default bila message pada body bukan string', () => {
    const result = runFilter(new ConflictException({ code: 'X_CONFLICT', message: ['a', 'b'] }));

    expect(result.body.error.code).toBe('X_CONFLICT');
    expect(result.body.error.message).toBe('Terjadi konflik data');
  });

  it('tidak mencatat error 4xx sebagai error server', () => {
    runFilter(new NotFoundException());

    expect(loggerError).not.toHaveBeenCalled();
  });
});
