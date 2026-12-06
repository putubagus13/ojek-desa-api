import { pairKey, planDistanceUpdates, sameLandmarks } from './distances.rules';

describe('planDistanceUpdates', () => {
  const ids = ['a', 'b', 'c'];
  const matrix = [
    [0, 100, 200],
    [110, 0, 300],
    [210, 310, 0],
  ];

  it('menulis semua pasangan berarah kecuali diagonal (jarak ke diri sendiri)', () => {
    const plan = planDistanceUpdates({ landmarkIds: ids, matrix, manualKeys: new Set() });

    expect(plan.writes).toHaveLength(6);
    expect(plan.writes).toContainEqual({ fromId: 'a', toId: 'b', meters: 100 });
    expect(plan.writes).toContainEqual({ fromId: 'b', toId: 'a', meters: 110 });
    expect(plan.writes.some((w) => w.fromId === w.toId)).toBe(false);
    expect(plan.skippedManual).toBe(0);
    expect(plan.unreachable).toEqual([]);
  });

  it('melewati pasangan yang dikoreksi manual (tidak tertimpa) dan menghitungnya', () => {
    const manualKeys = new Set([pairKey('a', 'b'), pairKey('c', 'a')]);

    const plan = planDistanceUpdates({ landmarkIds: ids, matrix, manualKeys });

    expect(plan.writes).toHaveLength(4);
    expect(plan.writes).not.toContainEqual(expect.objectContaining({ fromId: 'a', toId: 'b' }));
    expect(plan.writes).toContainEqual({ fromId: 'b', toId: 'a', meters: 110 });
    expect(plan.skippedManual).toBe(2);
  });

  it('manual berarah: koreksi A→B tidak melindungi B→A', () => {
    const plan = planDistanceUpdates({
      landmarkIds: ids,
      matrix,
      manualKeys: new Set([pairKey('a', 'b')]),
    });

    expect(plan.writes).toContainEqual({ fromId: 'b', toId: 'a', meters: 110 });
  });

  it('pasangan tidak terjangkau (null) dilaporkan dan tidak ditulis', () => {
    const withGap = [
      [0, null, 200],
      [110, 0, 300],
      [210, 310, 0],
    ];

    const plan = planDistanceUpdates({ landmarkIds: ids, matrix: withGap, manualKeys: new Set() });

    expect(plan.unreachable).toEqual([{ fromId: 'a', toId: 'b' }]);
    expect(plan.writes).toHaveLength(5);
  });

  it('pasangan manual yang kebetulan tidak terjangkau dihitung manual, bukan tidak terjangkau', () => {
    const withGap = [
      [0, null, 200],
      [110, 0, 300],
      [210, 310, 0],
    ];

    const plan = planDistanceUpdates({
      landmarkIds: ids,
      matrix: withGap,
      manualKeys: new Set([pairKey('a', 'b')]),
    });

    expect(plan.unreachable).toEqual([]);
    expect(plan.skippedManual).toBe(1);
  });

  it('satu patokan atau tidak ada tidak menghasilkan pasangan', () => {
    expect(
      planDistanceUpdates({ landmarkIds: ['a'], matrix: [[0]], manualKeys: new Set() }).writes,
    ).toEqual([]);
    expect(
      planDistanceUpdates({ landmarkIds: [], matrix: [], manualKeys: new Set() }).writes,
    ).toEqual([]);
  });
});

describe('sameLandmarks', () => {
  const base = [
    { id: 'a', lat: -8.4, lng: 115.2 },
    { id: 'b', lat: -8.5, lng: 115.3 },
  ];

  it('sama bila id dan koordinat sama, tidak peduli urutan', () => {
    expect(sameLandmarks(base, [base[1], base[0]])).toBe(true);
  });

  it.each([
    ['koordinat bergeser', [{ id: 'a', lat: -8.4001, lng: 115.2 }, base[1]]],
    ['patokan bertambah', [...base, { id: 'c', lat: 0.1, lng: 0.1 }]],
    ['patokan berkurang', [base[0]]],
    ['id berganti', [base[0], { id: 'x', lat: -8.5, lng: 115.3 }]],
  ])('berbeda bila %s', (_label, other) => {
    expect(sameLandmarks(base, other)).toBe(false);
  });
});
