/**
 * Menggantikan `fetch` global dengan gateway peta palsu: reverse geocode dan redirect link pendek.
 * Panggilan lain ditolak supaya test tidak pernah menyentuh jaringan. supertest memakai modul http
 * Node, bukan fetch, jadi request ke API tidak terpengaruh (sama seperti `osrm-mock.ts`).
 */
export interface MapsGatewayMock {
  /** URL yang diminta lewat `fetch`, berurutan. */
  calls: string[];
  restore: () => void;
}

export interface MapsGatewayOptions {
  /** Properti fitur pertama reverse geocode; `'fail'` = HTTP 500; `'empty'` (atau tanpa isi) = tanpa fitur. */
  geocode?: { name?: string; city?: string; county?: string } | 'fail' | 'empty';
  /** Peta `URL awal → Location` untuk link pendek. */
  redirects?: Record<string, string>;
}

function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function geocodeResponse(option: MapsGatewayOptions['geocode']): Response {
  if (option === 'fail') return new Response('{}', { status: 500 });
  const features = option === undefined || option === 'empty' ? [] : [{ properties: option }];
  return new Response(JSON.stringify({ type: 'FeatureCollection', features }), { status: 200 });
}

export function mockMapsGateway(options: MapsGatewayOptions = {}): MapsGatewayMock {
  const calls: string[] = [];
  const spy = jest.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = urlOf(input);
    calls.push(url);
    if (url.includes('/v1/geocode/reverse'))
      return Promise.resolve(geocodeResponse(options.geocode));
    const location = options.redirects?.[url];
    if (location !== undefined) {
      return Promise.resolve(new Response(null, { status: 302, headers: { location } }));
    }
    return Promise.reject(new Error('fetch tak terduga di test'));
  });
  return { calls, restore: () => spy.mockRestore() };
}
