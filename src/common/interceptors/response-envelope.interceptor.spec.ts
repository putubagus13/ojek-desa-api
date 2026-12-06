import { CallHandler, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { SkipEnvelope } from '../decorators/skip-envelope.decorator';
import { Paginated } from '../dto/pagination';
import { ResponseEnvelopeInterceptor } from './response-envelope.interceptor';

class PlainController {
  handler(): void {}
}

@SkipEnvelope()
class RawController {
  handler(): void {}
}

function contextFor(controller: new () => object): ExecutionContext {
  return {
    getClass: () => controller,
    getHandler: () => (controller.prototype as { handler: () => void }).handler,
  } as unknown as ExecutionContext;
}

async function run(controller: new () => object, result: unknown): Promise<unknown> {
  const interceptor = new ResponseEnvelopeInterceptor(new Reflector());
  const next: CallHandler = { handle: () => of(result) };
  return lastValueFrom(interceptor.intercept(contextFor(controller), next));
}

describe('ResponseEnvelopeInterceptor', () => {
  it('membungkus hasil handler menjadi { data }', async () => {
    expect(await run(PlainController, { id: '1' })).toEqual({ data: { id: '1' } });
  });

  it('membungkus array dan primitif', async () => {
    expect(await run(PlainController, [1, 2])).toEqual({ data: [1, 2] });
    expect(await run(PlainController, 0)).toEqual({ data: 0 });
  });

  it('mengubah undefined (handler void) menjadi { data: null }', async () => {
    expect(await run(PlainController, undefined)).toEqual({ data: null });
  });

  it('mengubah Paginated menjadi { data: items, meta }', async () => {
    const meta = { page: 1, pageSize: 20, total: 1, totalPages: 1 };

    expect(await run(PlainController, new Paginated(['a'], meta))).toEqual({
      data: ['a'],
      meta,
    });
  });

  it('tidak membungkus bila ditandai @SkipEnvelope()', async () => {
    expect(await run(RawController, { status: 'ok' })).toEqual({ status: 'ok' });
  });
});
