import type { IncomingMessage, ServerResponse } from 'node:http';
import { Writable } from 'node:stream';
import pino from 'pino';
import {
  LOG_REDACT_PATHS,
  REQUEST_ID_HEADER,
  generateRequestId,
  serializeRequest,
  serializeResponse,
} from './logger.config';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function fakeRequest(headerValue?: string): IncomingMessage {
  const headers: Record<string, string> =
    headerValue === undefined ? {} : { 'x-request-id': headerValue };
  return { headers } as unknown as IncomingMessage;
}

function fakeResponse(): { res: ServerResponse; setHeader: jest.Mock } {
  const setHeader = jest.fn();
  return { res: { setHeader } as unknown as ServerResponse, setHeader };
}

describe('generateRequestId', () => {
  it('memakai x-request-id dari klien bila formatnya aman', () => {
    const { res } = fakeResponse();

    expect(generateRequestId(fakeRequest('abc-123_X.9'), res)).toBe('abc-123_X.9');
  });

  it.each(['ada spasi', 'baris\nbaru', '<script>', 'x'.repeat(65), ''])(
    'mengganti x-request-id yang tidak aman dengan UUID: %j',
    (unsafe) => {
      const { res } = fakeResponse();

      expect(generateRequestId(fakeRequest(unsafe), res)).toMatch(UUID_PATTERN);
    },
  );

  it('membuat UUID bila klien tidak mengirim header', () => {
    const { res } = fakeResponse();

    expect(generateRequestId(fakeRequest(), res)).toMatch(UUID_PATTERN);
  });

  it('mengembalikan id yang sama di header respons agar bisa ditelusuri', () => {
    const { res, setHeader } = fakeResponse();

    const id = generateRequestId(fakeRequest('trace-1'), res);

    expect(setHeader).toHaveBeenCalledWith(REQUEST_ID_HEADER, id);
  });
});

describe('serializeRequest', () => {
  it('hanya mencatat id, method, dan path tanpa query string', () => {
    // Request asli membawa header (termasuk kredensial); serializer harus membuangnya.
    const incoming = {
      id: 'r1',
      method: 'GET',
      url: '/api/v1/customers?phone=6281234567890',
      headers: { authorization: 'Bearer rahasia' },
    };

    const logged = serializeRequest(incoming);

    expect(logged).toEqual({ id: 'r1', method: 'GET', url: '/api/v1/customers' });
  });
});

describe('serializeResponse', () => {
  it('hanya mencatat statusCode, tanpa header respons', () => {
    const outgoing = { statusCode: 201, headers: { 'set-cookie': 'sid=rahasia' } };

    expect(serializeResponse(outgoing)).toEqual({ statusCode: 201 });
  });
});

describe('LOG_REDACT_PATHS', () => {
  function logAndCapture(payload: Record<string, unknown>): string {
    let output = '';
    const stream = new Writable({
      write(chunk: Buffer, _encoding, done): void {
        output += chunk.toString();
        done();
      },
    });

    pino({ redact: LOG_REDACT_PATHS }, stream).info(payload, 'uji');
    return output;
  }

  it('menyensor header autentikasi dan cookie', () => {
    const output = logAndCapture({
      req: { headers: { authorization: 'Bearer token-rahasia', cookie: 'sid=cookie-rahasia' } },
    });

    expect(output).not.toContain('token-rahasia');
    expect(output).not.toContain('cookie-rahasia');
  });

  it('menyensor password, PIN, dan token pada objek yang dicatat', () => {
    const output = logAndCapture({
      user: { password: 'pw-rahasia', pin: '987654', refreshToken: 'rt-rahasia' },
      req: { body: { password: 'body-pw-rahasia', pin: '112233' } },
    });

    for (const secret of ['pw-rahasia', '987654', 'rt-rahasia', 'body-pw-rahasia', '112233']) {
      expect(output).not.toContain(secret);
    }
  });
});
