import { OrderStatus } from '@prisma/client';
import { alertMessage, evaluateOrderAlert, isNoDriver } from './order-alert.rules';

const thresholds = { notHeadingMin: 5, noPickupMin: 20 };
const NOW = new Date('2026-12-07T10:00:00Z');
const minutesAgo = (m: number, extraMs = 0): Date => new Date(NOW.getTime() - m * 60_000 - extraMs);
const at = (status: OrderStatus, m: number, extraMs = 0): ReturnType<typeof evaluateOrderAlert> =>
  evaluateOrderAlert({ status, statusChangedAt: minutesAgo(m, extraMs) }, NOW, thresholds);

describe('evaluateOrderAlert', () => {
  it('ASSIGNED: menyala tepat di batas notHeadingMin, belum menyala semenit sebelumnya', () => {
    expect(at('ASSIGNED', 4, 59_000)).toBeNull();
    expect(at('ASSIGNED', 5)).toEqual({ type: 'NOT_HEADING', minutes: 5 });
    expect(at('ASSIGNED', 30)).toEqual({ type: 'NOT_HEADING', minutes: 30 });
  });

  it('HEADING_PICKUP: memakai batas noPickupMin, bukan notHeadingMin', () => {
    expect(at('HEADING_PICKUP', 19, 59_000)).toBeNull();
    expect(at('HEADING_PICKUP', 20)).toEqual({ type: 'NO_PICKUP', minutes: 20 });
  });

  it.each(['NEW', 'CONFIRMED', 'WAITING_DRIVER', 'ON_TRIP', 'COMPLETED', 'CANCELLED'] as const)(
    '%s tidak pernah menyala berapa pun lamanya',
    (status) => {
      expect(at(status, 600)).toBeNull();
    },
  );

  it('mengikuti batas dari pengaturan', () => {
    const order = { status: 'ASSIGNED' as const, statusChangedAt: minutesAgo(8) };

    expect(evaluateOrderAlert(order, NOW, { ...thresholds, notHeadingMin: 10 })).toBeNull();
    expect(evaluateOrderAlert(order, NOW, { ...thresholds, notHeadingMin: 8 })).not.toBeNull();
  });
});

describe('alertMessage', () => {
  it('menyebut nomor order dan lama menit', () => {
    expect(alertMessage(27, { type: 'NOT_HEADING', minutes: 7 })).toBe(
      'Order #027 sudah 7 menit ditetapkan tetapi driver belum berangkat menjemput',
    );
    expect(alertMessage(3, { type: 'NO_PICKUP', minutes: 25 })).toContain('#003 sudah 25 menit');
  });
});

describe('NO_DRIVER dan isNoDriver', () => {
  it('menyala hanya saat order WAITING_DRIVER dan dispatch sudah menyerah, berapa pun lamanya', () => {
    const base = { statusChangedAt: minutesAgo(0) };

    expect(
      evaluateOrderAlert({ ...base, status: 'WAITING_DRIVER', noDriver: true }, NOW, thresholds),
    ).toEqual({
      type: 'NO_DRIVER',
      minutes: 0,
    });
    expect(
      evaluateOrderAlert({ ...base, status: 'WAITING_DRIVER', noDriver: false }, NOW, thresholds),
    ).toBeNull();
    expect(
      evaluateOrderAlert({ ...base, status: 'CONFIRMED', noDriver: true }, NOW, thresholds),
    ).toBeNull();
  });

  it.each([
    ['WAITING_DRIVER', { status: 'EXPIRED', attempt: 2 }, true],
    ['WAITING_DRIVER', { status: 'EXPIRED', attempt: 3 }, true],
    ['WAITING_DRIVER', { status: 'EXPIRED', attempt: 1 }, false],
    ['WAITING_DRIVER', { status: 'OPEN', attempt: 2 }, false],
    ['WAITING_DRIVER', { status: 'CANCELLED', attempt: 2 }, false],
    ['WAITING_DRIVER', { status: 'CLOSED', attempt: 2 }, false],
    ['ASSIGNED', { status: 'EXPIRED', attempt: 2 }, false],
    ['WAITING_DRIVER', undefined, false],
  ] as const)('%s dengan ronde terakhir %j → %s', (status, latest, expected) => {
    expect(isNoDriver(status, latest)).toBe(expected);
  });

  it('teks menyebut nomor order dan saran tindakan', () => {
    expect(alertMessage(27, { type: 'NO_DRIVER', minutes: 0 })).toContain(
      '#027 belum mendapat driver',
    );
  });
});
