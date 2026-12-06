import { buildNeighborRows, normalizeNeighborIds } from './zones.rules';

describe('normalizeNeighborIds', () => {
  it('membuang duplikat dan mempertahankan urutan kemunculan pertama', () => {
    expect(normalizeNeighborIds('z1', ['b', 'c', 'b', 'a', 'c'])).toEqual({
      ids: ['b', 'c', 'a'],
      includesSelf: false,
    });
  });

  it('melaporkan bila zona memasukkan dirinya sendiri sebagai tetangga', () => {
    expect(normalizeNeighborIds('z1', ['z1', 'b'])).toEqual({
      ids: ['z1', 'b'],
      includesSelf: true,
    });
  });

  it('daftar kosong berarti tidak punya tetangga', () => {
    expect(normalizeNeighborIds('z1', [])).toEqual({ ids: [], includesSelf: false });
  });
});

describe('buildNeighborRows', () => {
  it('menulis relasi dua arah untuk setiap tetangga', () => {
    expect(buildNeighborRows('a', ['b', 'c'])).toEqual([
      { zoneId: 'a', neighborId: 'b' },
      { zoneId: 'b', neighborId: 'a' },
      { zoneId: 'a', neighborId: 'c' },
      { zoneId: 'c', neighborId: 'a' },
    ]);
  });

  it('tanpa tetangga tidak menghasilkan baris', () => {
    expect(buildNeighborRows('a', [])).toEqual([]);
  });
});
