import { INestApplication } from '@nestjs/common';
import type { TestingModuleBuilder } from '@nestjs/testing';
import request from 'supertest';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { DISPATCH_QUEUE } from '../../src/modules/queue/queue.constants';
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

const QUEUE_CLEAR_TIMEOUT_MS = 5_000;

/** Mengosongkan antrean dispatch; dibatasi waktu agar job yang sedang diproses tidak membuat hook menggantung. */
async function clearQueue(app: INestApplication): Promise<void> {
  const queue = app.get<Queue>(getQueueToken(DISPATCH_QUEUE));
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, QUEUE_CLEAR_TIMEOUT_MS);
  });
  await Promise.race([queue.obliterate({ force: true }).catch(() => undefined), timeout]);
  clearTimeout(timer);
}

export const rawTokenOf = (cookie: string): string => cookie.replace('refresh_token=', '');

/**
 * Jam layanan sepanjang hari supaya tes yang menekan ON tidak bergantung pada jam saat tes dijalankan.
 * Tes yang menguji jam layanan (atau nilai bawaannya) mengatur sendiri atau memilih `defaultServiceHours`.
 */
async function openAllDay(prisma: PrismaService): Promise<void> {
  await prisma.appSetting.createMany({
    data: [
      { key: 'service.openAt', value: '00:00' },
      { key: 'service.closeAt', value: '23:59' },
    ],
  });
}

/**
 * Menyiapkan siklus hidup e2e: satu aplikasi per file, database dikosongkan sebelum tiap test.
 * Panggil di dalam `describe`; `onReady` menerima aplikasi dan Prisma setelah siap.
 */
export function useE2eApp(
  onReady: (context: E2eContext) => void,
  options: {
    defaultServiceHours?: boolean;
    /** Mengganti provider sebelum aplikasi dibuat, mis. `RoutingService` palsu (env `ROUTING_*` divalidasi saat import). */
    customize?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
  } = {},
): void {
  let context: E2eContext;

  beforeAll(async () => {
    const app = await createTestApp(options.customize);
    context = { app, prisma: app.get(PrismaService) };
    onReady(context);
  });

  beforeEach(async () => {
    await resetDatabase(context.prisma);
    if (!options.defaultServiceHours) await openAllDay(context.prisma);
    await clearQueue(context.app);
  });

  afterAll(async () => {
    // Antrean dikosongkan sebelum aplikasi ditutup supaya job tertunda tidak menyala di suite berikutnya.
    await clearQueue(context.app);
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
