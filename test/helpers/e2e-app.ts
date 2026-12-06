import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp, httpServer } from './create-test-app';
import { resetDatabase } from './reset-database';

export interface E2eContext {
  app: INestApplication;
  prisma: PrismaService;
}

export interface ErrorBody {
  error: { code: string; message: string; details?: { retryAfterSeconds?: number } };
}

export const rawTokenOf = (cookie: string): string => cookie.replace('refresh_token=', '');

/**
 * Menyiapkan siklus hidup e2e: satu aplikasi per file, database dikosongkan sebelum tiap test.
 * Panggil di dalam `describe`; `onReady` menerima aplikasi dan Prisma setelah siap.
 */
export function useE2eApp(onReady: (context: E2eContext) => void): void {
  let context: E2eContext;

  beforeAll(async () => {
    const app = await createTestApp();
    context = { app, prisma: app.get(PrismaService) };
    onReady(context);
  });

  beforeEach(async () => {
    await resetDatabase(context.prisma);
  });

  afterAll(async () => {
    await context.app.close();
  });
}

/** Pembantu request ke endpoint auth. */
export function authRequests(app: INestApplication): {
  api: () => ReturnType<typeof request>;
  login: (username: string, password: string) => request.Test;
  refresh: (cookie?: string) => request.Test;
} {
  const api = (): ReturnType<typeof request> => request(httpServer(app));
  return {
    api,
    login: (username, password) => api().post('/api/v1/auth/login').send({ username, password }),
    refresh: (cookie) => {
      const req = api().post('/api/v1/auth/refresh');
      return cookie ? req.set('Cookie', cookie) : req;
    },
  };
}
