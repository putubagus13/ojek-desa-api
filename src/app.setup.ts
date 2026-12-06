import './common/zod-locale';
import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { RequestHandler } from 'express';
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
  app.useLogger(app.get(Logger));
  app.use(buildSecurityHeaders());
  app.setGlobalPrefix(API_PREFIX, { exclude: [HEALTH_PATH] });
  app.useGlobalPipes(new ZodValidationPipe());
  app.useGlobalFilters(new HttpExceptionFilter());
  setupSwagger(app);
}
