import { RoutingError, buildTableUrl, parseTableResponse } from './osrm';

describe('buildTableUrl', () => {
  const points = [
    { lat: -8.4095, lng: 115.1889 },
    { lat: -8.41, lng: 115.19 },
  ];

  it('menyusun koordinat dengan urutan lng,lat (kebalikan dari lat,lng) dipisah titik koma', () => {
    expect(buildTableUrl('http://osrm:5000', points)).toBe(
      'http://osrm:5000/table/v1/driving/115.188900,-8.409500;115.190000,-8.410000?annotations=distance',
    );
  });

  it('tidak menggandakan garis miring di akhir alamat dasar', () => {
    expect(buildTableUrl('http://osrm:5000/', points)).toBe(
      buildTableUrl('http://osrm:5000', points),
    );
  });

  it('selalu memakai notasi desimal, bukan notasi ilmiah, untuk koordinat sangat kecil', () => {
    const url = buildTableUrl('http://x', [
      { lat: 0.0000004, lng: 1 },
      { lat: 2, lng: 3 },
    ]);

    expect(url).not.toMatch(/e-/i);
  });
});

describe('parseTableResponse', () => {
  const ok = (distances: unknown): unknown => ({ code: 'Ok', distances });

  it('membulatkan jarak ke meter bulat dan mempertahankan null (tidak terjangkau)', () => {
    expect(
      parseTableResponse(
        ok([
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

  it.each([
    ['bukan objek', 'teks'],
    ['kode bukan Ok', { code: 'NoTable', distances: [[0]] }],
    ['tanpa distances', { code: 'Ok' }],
    ['ukuran baris kurang', ok([[0, 1]])],
    ['ukuran kolom kurang', ok([[0], [1, 0]])],
    [
      'isi bukan angka',
      ok([
        [0, 'x'],
        [1, 0],
      ]),
    ],
    [
      'jarak negatif',
      ok([
        [0, -5],
        [1, 0],
      ]),
    ],
    [
      'jarak tak hingga',
      ok([
        [0, Number.POSITIVE_INFINITY],
        [1, 0],
      ]),
    ],
  ])('menolak respons rusak: %s', (_label, body) => {
    expect(() => parseTableResponse(body, 2)).toThrow(RoutingError);
  });
});
