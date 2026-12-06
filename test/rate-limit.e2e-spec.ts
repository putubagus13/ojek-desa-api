import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';

// Dibaca saat aplikasi dibuat, jadi harus diset sebelum helper (dan AppModule) di-import.
process.env.LOGIN_RATE_LIMIT_PER_MINUTE = '3';
process.env.RATE_LIMIT_PER_MINUTE = '8';

interface ErrorBody {
  error: { code: string; message: string };
}

describe('Batas laju (e2e)', () => {
  let app: INestApplication;
  let server: App;

  beforeEach(async () => {
    const { createTestApp, httpServer } = await import('./helpers/create-test-app');
    app = await createTestApp();
    server = httpServer(app);
  });

  afterEach(async () => {
    await app.close();
  });

  const login = (): request.Test =>
    request(server).post('/api/v1/auth/login').send({ username: 'siapa', password: 'apa-saja' });

  it('login dibatasi lebih ketat: permintaan ke-4 dalam semenit → 429 berformat seragam', async () => {
    for (let i = 0; i < 3; i += 1) await login().expect(401);

    const res = await login().expect(429);

    expect((res.body as ErrorBody).error).toEqual({
      code: 'TOO_MANY_REQUESTS',
      message: 'Terlalu banyak permintaan, coba lagi nanti',
    });
  });

  it('batas login tidak memblokir endpoint lain', async () => {
    for (let i = 0; i < 4; i += 1) await login();

    await request(server).get('/health').expect(200);
  });

  it('semua endpoint punya batas umum per IP', async () => {
    for (let i = 0; i < 8; i += 1) await request(server).get('/health').expect(200);

    const res = await request(server).get('/health').expect(429);

    expect((res.body as ErrorBody).error.code).toBe('TOO_MANY_REQUESTS');
  });
});
