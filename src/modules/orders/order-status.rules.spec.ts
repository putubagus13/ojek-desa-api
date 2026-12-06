import { OrderStatus } from '@prisma/client';
import {
  ORDER_STATUSES,
  canCancel,
  canTransition,
  isEditable,
  isTerminal,
} from './order-status.rules';

const S = OrderStatus;

/** Peta transisi yang sah menurut PRD FR-ORD-03 (dan alur dispatch bagian 7), ditulis ulang sebagai oracle uji. */
const ALLOWED: Record<OrderStatus, OrderStatus[]> = {
  NEW: [S.CONFIRMED, S.CANCELLED],
  CONFIRMED: [S.WAITING_DRIVER, S.NEW, S.CANCELLED],
  WAITING_DRIVER: [S.ASSIGNED, S.CANCELLED],
  ASSIGNED: [S.HEADING_PICKUP, S.WAITING_DRIVER, S.CANCELLED],
  HEADING_PICKUP: [S.ON_TRIP, S.WAITING_DRIVER, S.CANCELLED],
  ON_TRIP: [S.COMPLETED],
  COMPLETED: [],
  CANCELLED: [],
};

describe('canTransition', () => {
  it('mendefinisikan semua status', () => {
    expect([...ORDER_STATUSES].sort()).toEqual(Object.values(S).sort());
  });

  it.each(ORDER_STATUSES.flatMap((from) => ORDER_STATUSES.map((to) => [from, to] as const)))(
    '%s → %s sesuai tabel',
    (from, to) => {
      expect(canTransition(from, to)).toBe(ALLOWED[from].includes(to));
    },
  );

  it('alur normal NEW → CONFIRMED → WAITING_DRIVER → ASSIGNED → HEADING_PICKUP → ON_TRIP → COMPLETED sah', () => {
    const path = [
      S.NEW,
      S.CONFIRMED,
      S.WAITING_DRIVER,
      S.ASSIGNED,
      S.HEADING_PICKUP,
      S.ON_TRIP,
      S.COMPLETED,
    ];

    path.slice(1).forEach((to, i) => expect(canTransition(path[i] as OrderStatus, to)).toBe(true));
  });

  it('tidak ada transisi ke status yang sama', () => {
    ORDER_STATUSES.forEach((status) => expect(canTransition(status, status)).toBe(false));
  });

  it('tidak ada loncatan melewati tahap (NEW → ASSIGNED, CONFIRMED → ON_TRIP)', () => {
    expect(canTransition(S.NEW, S.ASSIGNED)).toBe(false);
    expect(canTransition(S.CONFIRMED, S.ON_TRIP)).toBe(false);
    expect(canTransition(S.WAITING_DRIVER, S.COMPLETED)).toBe(false);
  });

  it('status akhir tidak punya transisi keluar', () => {
    for (const to of ORDER_STATUSES) {
      expect(canTransition(S.COMPLETED, to)).toBe(false);
      expect(canTransition(S.CANCELLED, to)).toBe(false);
    }
  });

  it('setiap status non-akhir bisa mencapai COMPLETED atau CANCELLED (tidak ada jalan buntu)', () => {
    const reachesEnd = (from: OrderStatus, seen = new Set<OrderStatus>()): boolean => {
      if (isTerminal(from)) return true;
      seen.add(from);
      return ORDER_STATUSES.filter((to) => canTransition(from, to) && !seen.has(to)).some((to) =>
        reachesEnd(to, seen),
      );
    };

    ORDER_STATUSES.forEach((status) => expect(reachesEnd(status)).toBe(true));
  });
});

describe('canCancel (FR-ORD-06: hanya sebelum ON_TRIP)', () => {
  it.each([
    [S.NEW, true],
    [S.CONFIRMED, true],
    [S.WAITING_DRIVER, true],
    [S.ASSIGNED, true],
    [S.HEADING_PICKUP, true],
    [S.ON_TRIP, false],
    [S.COMPLETED, false],
    [S.CANCELLED, false],
  ])('%s → %s', (status, expected) => {
    expect(canCancel(status)).toBe(expected);
  });

  it('konsisten dengan canTransition(…, CANCELLED)', () => {
    ORDER_STATUSES.forEach((status) =>
      expect(canCancel(status)).toBe(canTransition(status, S.CANCELLED)),
    );
  });
});

describe('isEditable (ubah order hanya sebelum dispatch)', () => {
  it('hanya NEW dan CONFIRMED', () => {
    expect(ORDER_STATUSES.filter(isEditable).sort()).toEqual([S.CONFIRMED, S.NEW].sort());
  });
});
