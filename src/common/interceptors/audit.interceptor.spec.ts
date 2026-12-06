import { CallHandler, ExecutionContext, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, defer, lastValueFrom, of, throwError } from 'rxjs';
import { AuditContext } from '../../modules/audit/audit-context';
import { AuditEntry, AuditService } from '../../modules/audit/audit.service';
import { Audit, SkipAudit } from '../decorators/audit.decorator';
import { REDACTED } from '../utils/redact';
import { AuditInterceptor, deriveEntity } from './audit.interceptor';

class PlainController {
  handler(): void {}
}

class NamedController {
  @Audit('user.create', 'User')
  handler(): void {}

  @SkipAudit()
  skipped(): void {}
}

interface FakeRequest {
  method: string;
  user?: { id: string };
  params: Record<string, string>;
  body?: unknown;
  ip?: string;
  path: string;
  route?: { path: string };
}

function buildRequest(overrides: Partial<FakeRequest> = {}): FakeRequest {
  return {
    method: 'POST',
    user: { id: 'u1' },
    params: {},
    body: { name: 'Budi' },
    ip: '10.0.0.1',
    path: '/api/v1/users',
    route: { path: '/api/v1/users' },
    ...overrides,
  };
}

function contextFor(
  controller: new () => object,
  request: FakeRequest,
  handlerName = 'handler',
): ExecutionContext {
  const handler = (controller.prototype as Record<string, () => void>)[handlerName];
  return {
    getClass: () => controller,
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

interface Harness {
  record: jest.Mock<Promise<void>, [AuditEntry]>;
  auditContext: AuditContext;
  execute: (
    request: FakeRequest,
    options?: { controller?: new () => object; handler?: string; result?: Observable<unknown> },
  ) => Promise<unknown>;
}

function createHarness(): Harness {
  const record = jest.fn<Promise<void>, [AuditEntry]>().mockResolvedValue(undefined);
  const auditContext = new AuditContext();
  const interceptor = new AuditInterceptor(
    new Reflector(),
    { record } as unknown as AuditService,
    auditContext,
  );

  const execute: Harness['execute'] = (request, options = {}) => {
    const next: CallHandler = { handle: () => options.result ?? of({ id: 'new-1' }) };
    const context = contextFor(options.controller ?? PlainController, request, options.handler);
    return lastValueFrom(interceptor.intercept(context, next));
  };
  return { record, auditContext, execute };
}

describe('AuditInterceptor', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = createHarness();
  });

  afterEach(() => jest.restoreAllMocks());

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'mencatat aksi tulis %s oleh user login',
    async (method) => {
      await harness.execute(buildRequest({ method }));

      expect(harness.record).toHaveBeenCalledTimes(1);
      expect(harness.record.mock.calls[0]?.[0]).toMatchObject({ userId: 'u1', ip: '10.0.0.1' });
    },
  );

  it('tidak mencatat GET', async () => {
    await harness.execute(buildRequest({ method: 'GET' }));

    expect(harness.record).not.toHaveBeenCalled();
  });

  it('tidak mencatat bila tidak ada user login (publik)', async () => {
    await harness.execute(buildRequest({ user: undefined }));

    expect(harness.record).not.toHaveBeenCalled();
  });

  it('tidak mencatat endpoint yang ditandai @SkipAudit()', async () => {
    await harness.execute(buildRequest(), { controller: NamedController, handler: 'skipped' });

    expect(harness.record).not.toHaveBeenCalled();
  });

  it('memakai action dan entity dari @Audit()', async () => {
    await harness.execute(buildRequest(), { controller: NamedController });

    expect(harness.record.mock.calls[0]?.[0]).toMatchObject({
      action: 'user.create',
      entity: 'User',
    });
  });

  it('tanpa @Audit(), memakai nama rute sebagai action dan segmen pertama sebagai entity', async () => {
    const request = buildRequest({ route: { path: '/api/v1/users/:id/reset-password' } });

    await harness.execute(request);

    expect(harness.record.mock.calls[0]?.[0]).toMatchObject({
      action: 'POST /api/v1/users/:id/reset-password',
      entity: 'users',
    });
  });

  it('mengambil entityId dari parameter :id, atau dari id pada hasil bila tidak ada', async () => {
    await harness.execute(buildRequest({ params: { id: 'p-9' } }));
    await harness.execute(buildRequest());

    expect(harness.record.mock.calls[0]?.[0].entityId).toBe('p-9');
    expect(harness.record.mock.calls[1]?.[0].entityId).toBe('new-1');
  });

  it('menyensor password pada body yang dicatat', async () => {
    await harness.execute(buildRequest({ body: { name: 'Budi', password: 'rahasia-banget' } }));

    const data = harness.record.mock.calls[0]?.[0].data as { body: Record<string, unknown> };
    expect(data.body).toEqual({ name: 'Budi', password: REDACTED });
    expect(JSON.stringify(harness.record.mock.calls[0])).not.toContain('rahasia-banget');
  });

  it('mengambil reason dari body bila berupa string', async () => {
    await harness.execute(buildRequest({ body: { reason: 'lupa tutup shift' } }));
    await harness.execute(buildRequest({ body: { reason: 123 } }));

    expect(harness.record.mock.calls[0]?.[0].reason).toBe('lupa tutup shift');
    expect(harness.record.mock.calls[1]?.[0].reason).toBeNull();
  });

  it('menyertakan snapshot "sebelum" yang dititipkan service lewat AuditContext', async () => {
    const result = defer(() => {
      harness.auditContext.setBefore({ isActive: true, password: 'lama' });
      return of({ id: 'u2' });
    });

    await harness.execute(buildRequest({ method: 'PATCH', body: { isActive: false } }), { result });

    const data = harness.record.mock.calls[0]?.[0].data as Record<string, unknown>;
    expect(data).toEqual({
      body: { isActive: false },
      before: { isActive: true, password: REDACTED },
    });
  });

  it('tidak mencatat bila handler gagal, dan error diteruskan', async () => {
    const failing = throwError(() => new Error('gagal'));

    await expect(harness.execute(buildRequest(), { result: failing })).rejects.toThrow('gagal');
    expect(harness.record).not.toHaveBeenCalled();
  });

  it('kegagalan menulis audit tidak menggagalkan respons, tapi dicatat sebagai error', async () => {
    const loggerError = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    harness.record.mockRejectedValue(new Error('db mati'));

    await expect(harness.execute(buildRequest())).resolves.toEqual({ id: 'new-1' });
    expect(loggerError).toHaveBeenCalledTimes(1);
  });
});

describe('deriveEntity', () => {
  it.each([
    ['/api/v1/users/:id', 'users'],
    ['/api/v1/shifts/start', 'shifts'],
    ['/users', 'users'],
    ['/api/v1', 'unknown'],
    ['', 'unknown'],
  ])('%s -> %s', (path, expected) => {
    expect(deriveEntity(path)).toBe(expected);
  });
});
