import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { SWAGGER_PATH } from './common/constants/app.constants';
import { Env } from './config/env.schema';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  configureApp(app);
  app.enableShutdownHooks();

  const port = app.get(ConfigService<Env, true>).get('PORT', { infer: true });
  await app.listen(port);
  app.get(Logger).log(`API berjalan di http://localhost:${port} (Swagger: /${SWAGGER_PATH})`);
}

bootstrap().catch((error: unknown) => {
  // Biasanya env tidak valid: tampilkan pesannya saja, tanpa stack trace yang membingungkan.
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
