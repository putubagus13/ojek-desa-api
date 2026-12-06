import { compareNames, coordinatesChanged, isNullIsland, roundCoordinate } from './landmarks.rules';

describe('roundCoordinate', () => {
  it('membulatkan ke 6 desimal (±0,1 m), cukup presisi untuk patokan', () => {
    expect(roundCoordinate(-8.123456789)).toBe(-8.123457);
    expect(roundCoordinate(115.1)).toBe(115.1);
  });

  it('tidak menghasilkan -0', () => {
    expect(Object.is(roundCoordinate(-0.0000001), 0)).toBe(true);
  });
});

describe('isNullIsland', () => {
  it('titik 0,0 hampir pasti salah isi (Samudra Atlantik), bukan patokan desa', () => {
    expect(isNullIsland(0, 0)).toBe(true);
  });

  it('titik lain, termasuk salah satu sumbu nol, tetap valid', () => {
    expect(isNullIsland(0, 115.2)).toBe(false);
    expect(isNullIsland(-8.4, 0)).toBe(false);
  });
});

describe('coordinatesChanged', () => {
  const before = { lat: -8.4, lng: 115.2 };

  it('false bila koordinat tidak disentuh atau nilainya sama', () => {
    expect(coordinatesChanged(before, {})).toBe(false);
    expect(coordinatesChanged(before, { lat: -8.4, lng: 115.2 })).toBe(false);
  });

  it('true bila lat atau lng berbeda', () => {
    expect(coordinatesChanged(before, { lat: -8.5 })).toBe(true);
    expect(coordinatesChanged(before, { lng: 115.3 })).toBe(true);
  });

  it('perbedaan di bawah ketelitian 6 desimal dianggap sama', () => {
    expect(coordinatesChanged(before, { lat: -8.4000000004 })).toBe(false);
  });
});

describe('compareNames', () => {
  const sorted = (names: string[]): string[] =>
    names
      .map((name, i) => ({ name, id: String(i) }))
      .sort(compareNames)
      .map((item) => item.name);

  it('alfabet tanpa membedakan huruf besar/kecil', () => {
    expect(sorted(['Pasar Desa', 'balai desa', 'SD Negeri 1', 'Apotek'])).toEqual([
      'Apotek',
      'balai desa',
      'Pasar Desa',
      'SD Negeri 1',
    ]);
  });

  it('angka diurutkan sebagai bilangan', () => {
    expect(sorted(['SD 10', 'SD 2', 'SD 1'])).toEqual(['SD 1', 'SD 2', 'SD 10']);
  });

  it('nama yang sama diurutkan menurut id agar hasilnya stabil', () => {
    const items = [
      { name: 'Pasar', id: 'b' },
      { name: 'pasar', id: 'a' },
    ];

    expect(items.sort(compareNames).map((item) => item.id)).toEqual(['a', 'b']);
  });
});
