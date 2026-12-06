import { CandidateDriver, lossReason, rankCandidates, zoneDistance } from './dispatch.ranking';

const T0 = new Date('2026-12-07T08:00:00Z');
const at = (minutes: number): Date => new Date(T0.getTime() + minutes * 60_000);
const driver = (id: string, over: Partial<CandidateDriver> = {}): CandidateDriver => ({
  id,
  zoneId: 'A',
  headingToZone: false,
  ordersToday: 0,
  readySince: at(0),
  tappedAt: at(0),
  ...over,
});
const NEIGHBORS = { A: ['B'], B: ['A', 'C'], C: ['B'] };
const rank = (drivers: CandidateDriver[], pickupZoneId = 'A'): string[] =>
  rankCandidates({ pickupZoneId, zoneNeighbors: NEIGHBORS, drivers }).map((c) => c.id);

describe('zoneDistance', () => {
  it.each([
    ['zona sama', { zoneId: 'A', headingToZone: false }, 0],
    [
      'zona sama tetapi masih menuju ke sana → dihitung tetangga',
      { zoneId: 'A', headingToZone: true },
      1,
    ],
    ['zona tetangga', { zoneId: 'B', headingToZone: false }, 1],
    ['zona lain', { zoneId: 'C', headingToZone: false }, 2],
    ['zona tidak dikenal', { zoneId: 'Z', headingToZone: false }, 2],
  ] as const)('%s', (_label, d, expected) => {
    expect(zoneDistance(d, 'A', NEIGHBORS)).toBe(expected);
  });

  it('zona jemput tanpa data tetangga → selain zona sama dianggap jauh', () => {
    expect(zoneDistance({ zoneId: 'B', headingToZone: false }, 'Q', NEIGHBORS)).toBe(2);
  });
});

describe('rankCandidates (PRD 7.4)', () => {
  it('kriteria 1: zona sama mengalahkan tetangga, tetangga mengalahkan zona lain, apa pun kriteria lainnya', () => {
    const order = rank([
      driver('jauh', { zoneId: 'C', ordersToday: 0, readySince: at(-120) }),
      driver('tetangga', { zoneId: 'B', ordersToday: 0, readySince: at(-60) }),
      driver('sama', { zoneId: 'A', ordersToday: 9, readySince: at(30) }),
    ]);

    expect(order).toEqual(['sama', 'tetangga', 'jauh']);
  });

  it('kriteria 2: order hari ini paling sedikit menang (pemerataan), mengalahkan yang lebih lama menunggu', () => {
    expect(
      rank([
        driver('banyak', { ordersToday: 5, readySince: at(-90) }),
        driver('sedikit', { ordersToday: 1, readySince: at(10) }),
      ]),
    ).toEqual(['sedikit', 'banyak']);
  });

  it('kriteria 3: lebih lama menunggu menang bila zona dan jumlah order sama', () => {
    expect(
      rank([driver('baru', { readySince: at(5) }), driver('lama', { readySince: at(-5) })]),
    ).toEqual(['lama', 'baru']);
  });

  it('kriteria 4: tap lebih cepat menang bila semuanya sama', () => {
    expect(
      rank([driver('lambat', { tappedAt: at(2) }), driver('cepat', { tappedAt: at(1) })]),
    ).toEqual(['cepat', 'lambat']);
  });

  it('tanpa waktu tap (mode manual) diurutkan setelah yang punya, lalu id memutus seri secara stabil', () => {
    expect(
      rank([
        driver('b', { tappedAt: undefined }),
        driver('a', { tappedAt: undefined }),
        driver('c', { tappedAt: at(1) }),
      ]),
    ).toEqual(['c', 'a', 'b']);
  });

  it('driver menuju zona dihitung tetangga, jadi kalah dari yang sudah di zona', () => {
    expect(rank([driver('menuju', { headingToZone: true }), driver('di-zona')])).toEqual([
      'di-zona',
      'menuju',
    ]);
  });

  it('memberi rank 1..n, zoneDistance terisi, dan tidak mengubah masukan', () => {
    const input = [driver('x', { zoneId: 'B' }), driver('y')];
    const snapshot = JSON.stringify(input);

    const ranked = rankCandidates({ pickupZoneId: 'A', zoneNeighbors: NEIGHBORS, drivers: input });

    expect(ranked.map((c) => [c.id, c.rank, c.zoneDistance])).toEqual([
      ['y', 1, 0],
      ['x', 2, 1],
    ]);
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it('tanpa kandidat → daftar kosong', () => {
    expect(rank([])).toEqual([]);
  });
});

describe('lossReason', () => {
  const ranked = (a: CandidateDriver, b: CandidateDriver) => {
    const [winner, loser] = rankCandidates({
      pickupZoneId: 'A',
      zoneNeighbors: NEIGHBORS,
      drivers: [a, b],
    });
    return lossReason(winner, loser);
  };

  it('menyebut kriteria pertama yang membedakan', () => {
    expect(ranked(driver('a'), driver('b', { zoneId: 'B' }))).toBe('LOST_ZONE');
    expect(ranked(driver('a', { ordersToday: 1 }), driver('b', { ordersToday: 3 }))).toBe(
      'LOST_ORDERS',
    );
    expect(ranked(driver('a', { readySince: at(-5) }), driver('b', { readySince: at(5) }))).toBe(
      'LOST_WAIT',
    );
    expect(ranked(driver('a', { tappedAt: at(1) }), driver('b', { tappedAt: at(2) }))).toBe(
      'LOST_TIME',
    );
  });

  it('zona berbeda tetapi order juga berbeda: yang dilaporkan tetap zona (kriteria pertama)', () => {
    expect(
      ranked(driver('a', { ordersToday: 9 }), driver('b', { zoneId: 'B', ordersToday: 0 })),
    ).toBe('LOST_ZONE');
  });
});
