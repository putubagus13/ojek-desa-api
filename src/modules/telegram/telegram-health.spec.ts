import { FailureCounter, isBotFailure } from './telegram-health';

describe('isBotFailure', () => {
  it.each([
    [{ ok: false, network: true }, true],
    [{ ok: false, errorCode: 401 }, true],
    [{ ok: false, errorCode: 429 }, true],
    [{ ok: false, errorCode: 500 }, true],
    [{ ok: false, errorCode: 502 }, true],
    [{ ok: false, errorCode: 400 }, false],
    [{ ok: false, errorCode: 403 }, false],
    [{ ok: false, errorCode: 404 }, false],
    [{ ok: true }, false],
  ])('%j → %s', (outcome, expected) => {
    expect(isBotFailure(outcome)).toBe(expected);
  });
});

describe('FailureCounter', () => {
  it('tidak sehat tepat pada kegagalan ke-3 berturut-turut, sekali saja', () => {
    const counter = new FailureCounter(3);

    expect(counter.failure('a')).toBeNull();
    expect(counter.failure('b')).toBeNull();
    expect(counter.failure('c')).toEqual({ healthy: false, lastError: 'c' });
    expect(counter.failure('d')).toBeNull();
    expect(counter.healthy).toBe(false);
  });

  it('satu sukses di tengah mengulang hitungan', () => {
    const counter = new FailureCounter(3);

    counter.failure('a');
    counter.failure('b');
    expect(counter.success()).toBeNull();
    expect(counter.failure('c')).toBeNull();
    expect(counter.failure('d')).toBeNull();
    expect(counter.failure('e')).toEqual({ healthy: false, lastError: 'e' });
  });

  it('pulih sekali saat sukses setelah tidak sehat', () => {
    const counter = new FailureCounter(3);
    ['a', 'b', 'c'].forEach((reason) => counter.failure(reason));

    expect(counter.success()).toEqual({ healthy: true });
    expect(counter.success()).toBeNull();
    expect(counter.healthy).toBe(true);
  });
});
