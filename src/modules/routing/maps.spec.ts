import { buildMatrixUrl, parseMatrixResponse } from './maps';
import { RoutingError } from './osrm';

describe('buildMatrixUrl', () => {
  const points = [
    { lat: -8.4095, lng: 115.1889 },
    { lat: -8.41, lng: 115.19 },
  ];

  it('menyusun koordinat dengan urutan lat,lng (kebalikan OSRM) dipisah titik koma', () => {
    expect(buildMatrixUrl('https://maps.example', points)).toBe(
      'https://maps.example/v1/matrix/moto/-8.409500,115.188900;-8.410000,115.190000',
    );
  });

  it('selalu memakai mode motor, bukan mobil (ojek motor; jarak mobil tidak dipakai)', () => {
    const url = buildMatrixUrl('https://maps.example', points);

    expect(url).toContain('/v1/matrix/moto/');
    expect(url).not.toContain('/car/');
  });

  it('tidak menggandakan garis miring di akhir alamat dasar', () => {
    expect(buildMatrixUrl('https://maps.example/', points)).toBe(
      buildMatrixUrl('https://maps.example', points),
    );
  });

  it('selalu memakai notasi desimal, bukan notasi ilmiah, untuk koordinat sangat kecil', () => {
    const url = buildMatrixUrl('https://x', [
      { lat: 0.0000004, lng: 1 },
      { lat: 2, lng: 3 },
    ]);

    expect(url).not.toMatch(/e-/i);
  });
});

describe('parseMatrixResponse', () => {
  const okBody = (meters: unknown): Record<string, unknown> => ({
    ok: true,
    mode: 'moto',
    sources: [0, 1],
    targets: [0, 1],
    meters,
    seconds: [
      [0, 10],
      [12, 0],
    ],
  });

  it('membulatkan jarak ke meter bulat dan mempertahankan null (tidak terhubung)', () => {
    expect(
      parseMatrixResponse(
        okBody([
          [0, 1234.6],
          [null, 0],
        ]),
        2,
      ),
    ).toEqual([
      [0, 1235],
      [null, 0],
    ]);
  });

  it('mengabaikan field lain, termasuk seconds yang tidak dipakai API', () => {
    const body = {
      ...okBody([
        [0, 5],
        [6, 0],
      ]),
      seconds: 'tidak dipakai',
    };

    expect(parseMatrixResponse(body, 2)).toEqual([
      [0, 5],
      [6, 0],
    ]);
  });

  it.each([
    ['bukan objek', 'teks'],
    ['ok bernilai false (gateway menjawab HTTP 200)', { ok: false, reason: 'no_route' }],
    ['ok berupa teks', { ...okBody([[0]]), ok: 'true' }],
    ['tanpa meters', { ok: true }],
    ['ukuran baris kurang', okBody([[0, 1]])],
    ['ukuran kolom kurang', okBody([[0], [1, 0]])],
    [
      'isi bukan angka',
      okBody([
        [0, 'x'],
        [1, 0],
      ]),
    ],
    [
      'jarak negatif',
      okBody([
        [0, -5],
        [1, 0],
      ]),
    ],
    [
      'jarak tak hingga',
      okBody([
        [0, Number.POSITIVE_INFINITY],
        [1, 0],
      ]),
    ],
  ])('menolak respons rusak: %s', (_label, body) => {
    expect(() => parseMatrixResponse(body, 2)).toThrow(RoutingError);
  });

  it('mencatat alasan dari gateway di pesan galat supaya terlihat di log', () => {
    expect(() => parseMatrixResponse({ ok: false, reason: 'no_route' }, 2)).toThrow(/no_route/);
  });

  it('memotong alasan yang terlalu panjang agar log tidak dibanjiri', () => {
    const act = (): unknown => parseMatrixResponse({ ok: false, reason: 'x'.repeat(500) }, 2);

    expect(act).toThrow(RoutingError);
    expect(act).not.toThrow(/x{100}/);
  });
});
