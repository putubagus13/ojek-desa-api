import './common/zod-locale';
import { INestApplication, RequestMethod } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import type { Express, RequestHandler } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { ZodValidationPipe, cleanupOpenApiDoc } from 'nestjs-zod';
import {
  API_PREFIX,
  API_VERSION,
  HEALTH_PATH,
  SWAGGER_JSON_PATH,
  SWAGGER_PATH,
} from './common/constants/app.constants';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { Env } from './config/env.schema';
import { REFRESH_COOKIE_NAME } from './modules/auth/auth.constants';
import { WEBHOOK_ROUTE } from './modules/telegram/telegram.constants';
import { RealtimeIoAdapter } from './modules/realtime/realtime-io.adapter';

/**
 * Swagger UI memakai skrip dan gaya inline, yang diblokir CSP bawaan helmet.
 * Kelonggaran ini hanya berlaku untuk halaman dokumentasi, bukan endpoint API.
 */
function buildSecurityHeaders(): RequestHandler {
  const apiHeaders = helmet();
  const docsHeaders = helmet({
    contentSecurityPolicy: {
      directives: {
        ...helmet.contentSecurityPolicy.getDefaultDirectives(),
        'script-src': ["'self'", "'unsafe-inline'"],
        // Tanpa ini browser memaksa aset docs lewat https dan gagal dimuat di http lokal.
        'upgrade-insecure-requests': null,
      },
    },
  });

  return (req, res, next) =>
    (req.path.startsWith(`/${SWAGGER_PATH}`) ? docsHeaders : apiHeaders)(req, res, next);
}

function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('Ojek Desa API')
    .setDescription('Kontrak API backend Ojek Desa. Frontend men-generate tipe dari dokumen ini.')
    .setVersion(API_VERSION)
    .addBearerAuth()
    // Argumen ke-3 adalah nama skema yang dirujuk `@ApiCookieAuth()` di controller.
    .addCookieAuth(REFRESH_COOKIE_NAME, undefined, REFRESH_COOKIE_NAME)
    .build();
  const document = SwaggerModule.createDocument(app, config);

  SwaggerModule.setup(SWAGGER_PATH, app, cleanupOpenApiDoc(document), {
    jsonDocumentUrl: SWAGGER_JSON_PATH,
  });
}

/**
 * Pengaturan aplikasi yang dipakai bersama oleh `main.ts` dan test e2e, supaya test
 * menguji konfigurasi yang sama persis dengan produksi.
 */
export function configureApp(app: INestApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  app.useLogger(app.get(Logger));
  // Di belakang reverse proxy, tanpa ini `req.ip` berisi IP proxy: rate limit per IP dan
  // kolom `ip` di audit jadi tidak berguna. Isi TRUST_PROXY sesuai jumlah proxy di depan.
  (app.getHttpAdapter().getInstance() as Express).set(
    'trust proxy',
    config.get('TRUST_PROXY', { infer: true }),
  );
  app.use(buildSecurityHeaders());
  app.use(cookieParser());
  // Hanya dashboard (APP_URL) yang boleh memanggil API dari browser, dengan cookie refresh token.
  const dashboardOrigin = new URL(config.get('APP_URL', { infer: true })).origin;
  app.enableCors({ origin: dashboardOrigin, credentials: true });
  app.useWebSocketAdapter(new RealtimeIoAdapter(app, dashboardOrigin));
  // Webhook Telegram tanpa prefix (PRD 13): URL-nya didaftarkan manual ke Telegram.
  app.setGlobalPrefix(API_PREFIX, {
    exclude: [HEALTH_PATH, { path: WEBHOOK_ROUTE, method: RequestMethod.POST }],
  });
  app.useGlobalPipes(new ZodValidationPipe());
  app.useGlobalFilters(new HttpExceptionFilter());
  setupSwagger(app);
}
