import { MAP_LINK_MAX_REDIRECTS } from './locations.constants';
import { followShortLink } from './map-link.redirects';

const SHORT = 'https://maps.app.goo.gl/AbC123';
const FULL = 'https://www.google.com/maps/place/Pasar+Desa/@-5.1,105.1,17z';

const redirect = (to: string, status = 302): Response =>
  new Response(null, { status, headers: { location: to } });

/** `fetch` palsu: menjawab sesuai urutan `steps`; langkah terakhir diulang bila panggilan lebih banyak. */
function fakeFetch(...steps: (Response | Error)[]): {
  fetchFn: typeof fetch;
  calls: { url: string; init: RequestInit | undefined }[];
} {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchFn: typeof fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    const step = steps[Math.min(calls.length, steps.length) - 1];
    return step instanceof Error ? Promise.reject(step) : Promise.resolve(step.clone());
  };
  return { fetchFn, calls };
}

describe('followShortLink', () => {
  it('mengikuti satu redirect ke link penuh tanpa mengikuti otomatis dan dengan batas waktu', async () => {
    const { fetchFn, calls } = fakeFetch(redirect(FULL));

    await expect(followShortLink(SHORT, fetchFn)).resolves.toBe(FULL);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(SHORT);
    expect(calls[0]?.init?.redirect).toBe('manual');
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('mengikuti dua lompatan (goo.gl → maps.app.goo.gl → link penuh)', async () => {
    const { fetchFn, calls } = fakeFetch(redirect(SHORT), redirect(FULL));

    await expect(followShortLink('https://goo.gl/maps/A', fetchFn)).resolves.toBe(FULL);

    expect(calls.map((call) => call.url)).toEqual(['https://goo.gl/maps/A', SHORT]);
  });

  it('menyelesaikan Location relatif terhadap URL saat ini', async () => {
    const { fetchFn, calls } = fakeFetch(redirect('/Next99'), redirect(FULL));

    await expect(followShortLink(SHORT, fetchFn)).resolves.toBe(FULL);

    expect(calls[1]?.url).toBe('https://maps.app.goo.gl/Next99');
  });

  it('menolak Location ke host di luar allowlist tanpa memanggil host itu', async () => {
    const consent = 'https://consent.google.com/ml?continue=https://maps.google.com';
    const { fetchFn, calls } = fakeFetch(redirect(consent), redirect(FULL));

    await expect(followShortLink(SHORT, fetchFn)).resolves.toBeNull();

    expect(calls).toHaveLength(1);
  });

  it('menolak Location yang memakai http, walau hostnya dikenal', async () => {
    const { fetchFn } = fakeFetch(redirect('http://maps.google.com/?q=-5.23,105.82'));

    await expect(followShortLink(SHORT, fetchFn)).resolves.toBeNull();
  });

  it('berhenti setelah MAP_LINK_MAX_REDIRECTS lompatan', async () => {
    const { fetchFn, calls } = fakeFetch(redirect('https://maps.app.goo.gl/Loop'));

    await expect(followShortLink(SHORT, fetchFn)).resolves.toBeNull();

    expect(calls).toHaveLength(MAP_LINK_MAX_REDIRECTS);
  });

  it.each([
    ['respons 200 (bukan redirect)', new Response('ok', { status: 200 })],
    ['redirect tanpa header Location', new Response(null, { status: 302 })],
  ])('mengembalikan null untuk %s', async (_name, response) => {
    const { fetchFn } = fakeFetch(response);

    await expect(followShortLink(SHORT, fetchFn)).resolves.toBeNull();
  });

  it.each([
    ['jaringan gagal', new Error('fetch failed')],
    ['waktu habis', new DOMException('The operation timed out', 'TimeoutError')],
  ])('mengembalikan null (tanpa melempar) saat %s', async (_name, error) => {
    const { fetchFn } = fakeFetch(error);

    await expect(followShortLink(SHORT, fetchFn)).resolves.toBeNull();
  });

  it('tidak memanggil fetch bila URL awal bukan link pendek', async () => {
    const { fetchFn, calls } = fakeFetch(redirect(FULL));

    await expect(followShortLink('https://example.com/x', fetchFn)).resolves.toBeNull();

    expect(calls).toHaveLength(0);
  });
});
