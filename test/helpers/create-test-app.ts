import { INestApplication } from '@nestjs/common';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import type { App } from 'supertest/types';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { TELEGRAM_BOT_OPTIONS } from '../../src/modules/telegram/telegram.constants';
import { FakeTelegram, registerFakeTelegram } from './fake-telegram';
import { ElevationProbeController, ProbeController, RoleProbeController } from './probe.controller';

export const FAKE_USER_HEADER = 'x-test-user-id';

/**
 * Membuat aplikasi seperti produksi (`configureApp`) ditambah controller probe.
 * Header `x-test-user-id` mengisi `req.user` tanpa login; hanya berguna untuk endpoint
 * `@Public()` milik probe (mis. uji audit). Endpoint sungguhan tetap butuh token asli.
 */
export async function createTestApp(
  customize: (builder: TestingModuleBuilder) => TestingModuleBuilder = (b) => b,
): Promise<INestApplication> {
  const builder = Test.createTestingModule({
    imports: [AppModule],
    controllers: [ProbeController, RoleProbeController, ElevationProbeController],
  });
  // Test tidak pernah boleh menyentuh jaringan Telegram: semua panggilan API dicegat dan dicatat.
  const fakeTelegram = new FakeTelegram();
  builder.overrideProvider(TELEGRAM_BOT_OPTIONS).useValue(fakeTelegram.options);
  const moduleRef = await customize(builder).compile();
  const app = moduleRef.createNestApplication();
  registerFakeTelegram(app, fakeTelegram);
  configureApp(app);
  app.use((req: Request & { user?: { id: string } }, _res: Response, next: NextFunction) => {
    const id = req.headers[FAKE_USER_HEADER];
    if (typeof id === 'string') req.user = { id };
    next();
  });
  await app.init();
  return app;
}

/** `getHttpServer()` bertipe `any`; dibungkus agar tidak menyebar ke seluruh test. */
export function httpServer(app: INestApplication): App {
  return app.getHttpServer() as App;
}
