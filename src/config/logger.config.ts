import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Params } from 'nestjs-pino';
import { HEALTH_PATH } from '../common/constants/app.constants';
import type { Env } from './env.schema';

export const REQUEST_ID_HEADER = 'x-request-id';

/** Batas dan karakter aman untuk id dari klien, supaya tidak bisa menyisipkan baris log palsu. */
const MAX_REQUEST_ID_LENGTH = 64;
const SAFE_REQUEST_ID = /^[\w.-]+$/;

/**
 * Field yang disensor dari log. Password, PIN, dan token tidak boleh pernah tercatat
 * (CLAUDE.md, NFR-05). Wildcard `*` mencakup satu tingkat objek.
 */
export const LOG_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'req.body.password',
  'req.body.pin',
  '*.password',
  '*.passwordHash',
  '*.pin',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
];

/** Memakai `x-request-id` klien bila aman, selain itu membuat UUID. Id selalu dikembalikan di header respons. */
export function generateRequestId(req: IncomingMessage, res: ServerResponse): string {
  const incoming = req.headers[REQUEST_ID_HEADER];
  const isUsable =
    typeof incoming === 'string' &&
    incoming.length > 0 &&
    incoming.length <= MAX_REQUEST_ID_LENGTH &&
    SAFE_REQUEST_ID.test(incoming);

  const id = isUsable ? incoming : randomUUID();
  res.setHeader(REQUEST_ID_HEADER, id);
  return id;
}

interface LoggableRequest {
  id?: unknown;
  method?: string;
  url?: string;
}

/**
 * Hanya id, method, dan path yang dicatat. Query string dibuang karena bisa memuat
 * nomor customer; header dibuang karena bisa memuat kredensial.
 */
export function serializeRequest(req: LoggableRequest): Record<string, unknown> {
  return { id: req.id, method: req.method, url: req.url?.split('?')[0] };
}

/** Hanya status yang dicatat; header respons (mis. set-cookie) tidak perlu masuk log. */
export function serializeResponse(res: { statusCode?: number }): Record<string, unknown> {
  return { statusCode: res.statusCode };
}

export function buildLoggerParams(env: Pick<Env, 'NODE_ENV' | 'LOG_LEVEL'>): Params {
  return {
    pinoHttp: {
      level: env.LOG_LEVEL,
      genReqId: generateRequestId,
      redact: LOG_REDACT_PATHS,
      serializers: { req: serializeRequest, res: serializeResponse },
      // Health check dipanggil berkala oleh monitor; tidak perlu memenuhi log.
      autoLogging: { ignore: (req) => req.url === `/${HEALTH_PATH}` },
      transport:
        env.NODE_ENV === 'development'
          ? { target: 'pino-pretty', options: { singleLine: true, translateTime: 'SYS:standard' } }
          : undefined,
    },
  };
}
