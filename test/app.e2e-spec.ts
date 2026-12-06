import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, httpServer } from './helpers/create-test-app';

interface ErrorBody {
  error: { code: string; message: string; details?: unknown };
}

describe('API (e2e) dengan database nyata', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health → 200 dan database up, tanpa dibungkus envelope', async () => {
    const res = await request(httpServer(app)).get('/health').expect(200);

    expect(res.body).toMatchObject({ status: 'ok', info: { database: { status: 'up' } } });
    expect(res.body).not.toHaveProperty('data');
  });

  it('respons sukses dibungkus { data }', async () => {
    const res = await request(httpServer(app)).get('/api/v1/probe').expect(200);

    expect(res.body).toEqual({ data: [] });
  });

  it('rute tak dikenal → 404 dengan format error seragam berbahasa Indonesia', async () => {
    const res = await request(httpServer(app)).get('/api/v1/tidak-ada').expect(404);

    expect(res.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'Sumber daya tidak ditemukan' },
    });
  });

  it('body tidak valid → 400 VALIDATION_ERROR dengan details per field', async () => {
    const res = await request(httpServer(app))
      .post('/api/v1/probe')
      .send({ name: 'ab' })
      .expect(400);

    const body = res.body as ErrorBody;
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.message).toBe('Data yang dikirim tidak valid');
    expect(body.error.details).toEqual([{ path: 'name', message: expect.any(String) as string }]);
  });

  it('pesan validasi zod berbahasa Indonesia', async () => {
    const res = await request(httpServer(app)).post('/api/v1/probe').send({}).expect(400);

    expect(JSON.stringify((res.body as ErrorBody).error.details)).toMatch(/diharapkan|diterima/i);
  });

  it('/api/docs-json memuat OpenAPI dengan path /health', async () => {
    const res = await request(httpServer(app)).get('/api/docs-json').expect(200);

    const doc = res.body as { openapi: string; info: { title: string }; paths: object };
    expect(doc.openapi).toMatch(/^3\./);
    expect(doc.info.title).toBe('Ojek Desa API');
    expect(Object.keys(doc.paths)).toContain('/health');
  });

  it('/api/docs menyajikan Swagger UI dengan CSP yang mengizinkan skrip inline', async () => {
    const res = await request(httpServer(app)).get('/api/docs').redirects(1).expect(200);

    expect(res.headers['content-type']).toMatch(/html/);
    expect(res.headers['content-security-policy']).toContain("script-src 'self' 'unsafe-inline'");
  });

  it('endpoint API memakai header keamanan ketat dan tidak membocorkan x-powered-by', async () => {
    const res = await request(httpServer(app)).get('/health').expect(200);

    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    // Skrip inline hanya boleh di halaman docs; style-src bawaan helmet memang memuatnya.
    expect(res.headers['content-security-policy']).toContain("script-src 'self';");
  });

  it('mengembalikan x-request-id dari klien, atau membuat baru bila tidak ada', async () => {
    const given = await request(httpServer(app)).get('/health').set('x-request-id', 'trace-42');
    const generated = await request(httpServer(app)).get('/health');

    expect(given.headers['x-request-id']).toBe('trace-42');
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('API (e2e) saat database mati', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const dbDown = {
      $connect: jest.fn(),
      $disconnect: jest.fn(),
      $queryRaw: jest
        .fn()
        .mockRejectedValue(new Error("Can't reach database server at `db.internal:5432`")),
    };
    app = await createTestApp((builder) =>
      builder.overrideProvider(PrismaService).useValue(dbDown),
    );
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health → 503 berformat seragam tanpa membocorkan host database', async () => {
    const res = await request(httpServer(app)).get('/health').expect(503);

    const body = res.body as ErrorBody;
    expect(body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(body.error.details).toMatchObject({ database: { status: 'down' } });
    expect(JSON.stringify(res.body)).not.toContain('db.internal');
  });
});
