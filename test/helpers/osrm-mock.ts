/**
 * Menggantikan `fetch` global (hanya dipakai RoutingService) dengan server OSRM palsu, supaya
 * test tidak bergantung pada internet. supertest memakai modul http Node, bukan fetch, jadi
 * request ke API tidak terpengaruh.
 */
export type Coordinate = { lng: number; lat: number };
export type MatrixBuilder = (points: Coordinate[]) => (number | null)[][];

export interface OsrmMock {
  calls: string[];
  restore: () => void;
}

/** `fetch` menerima string, URL, atau Request; RoutingService hanya memakai string. */
function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

export function parseCoordinates(url: string): Coordinate[] {
  const raw = /\/table\/v1\/driving\/([^?]+)/.exec(url)?.[1] ?? '';
  return raw.split(';').map((pair) => {
    const [lng, lat] = pair.split(',').map(Number);
    return { lng: lng ?? Number.NaN, lat: lat ?? Number.NaN };
  });
}

/** Jarak sintetis yang deterministik dan tidak simetris: A→B ≠ B→A (meniru jalan satu arah). */
export const syntheticMatrix: MatrixBuilder = (points) =>
  points.map((from, i) =>
    points.map((to, j) =>
      i === j
        ? 0
        : Math.round(
            Math.abs(from.lat - to.lat) * 111_000 + Math.abs(from.lng - to.lng) * 111_000,
          ) + (i < j ? 0 : 40),
    ),
  );

export function mockOsrm(build: MatrixBuilder = syntheticMatrix): OsrmMock {
  const calls: string[] = [];
  const spy = jest.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = urlOf(input);
    calls.push(url);
    const distances = build(parseCoordinates(url));
    return Promise.resolve(
      new Response(JSON.stringify({ code: 'Ok', distances }), { status: 200 }),
    );
  });
  return { calls, restore: () => spy.mockRestore() };
}

export type OsrmFailure =
  'http-500' | 'network' | 'timeout' | 'bad-json' | 'bad-code' | 'wrong-size';

export function mockOsrmFailure(kind: OsrmFailure): OsrmMock {
  const calls: string[] = [];
  const spy = jest.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    calls.push(urlOf(input));
    switch (kind) {
      case 'http-500':
        return Promise.resolve(new Response('error', { status: 500 }));
      case 'network':
        return Promise.reject(new TypeError('fetch failed'));
      case 'timeout':
        return Promise.reject(
          new DOMException('The operation was aborted due to timeout', 'TimeoutError'),
        );
      case 'bad-json':
        return Promise.resolve(new Response('<html>bukan json</html>', { status: 200 }));
      case 'bad-code':
        return Promise.resolve(new Response(JSON.stringify({ code: 'NoTable' }), { status: 200 }));
      case 'wrong-size':
        return Promise.resolve(
          new Response(JSON.stringify({ code: 'Ok', distances: [[0]] }), { status: 200 }),
        );
    }
  });
  return { calls, restore: () => spy.mockRestore() };
}
